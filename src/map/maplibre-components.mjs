import { optionsFor, MapComponent } from './component.mjs';
import { FlightLayer, PulsePointLayer, RadarScanLayer, HexagonLayer } from './layers/maplibre.mjs';

const MAPLIBRE_SPEC_OPTIONS = Object.freeze({
  flight: ['deck', 'duration', 'trailLength', 'heightRatio'],
  pulse: ['color', 'radius'],
  radar: ['radiusMeters', 'period', 'sweepAngle', 'opacity', 'color'],
  hexagon: ['cellSize', 'aggregation', 'valueField', 'mode', 'heightScale'],
});

const specialVizNamespaces = new WeakMap();
const specialVizResources = {
  flight: { sources: [], layers: [] },
  pulse: { sources: [''], layers: ['-halo', '-core'] },
  radar: {
    sources: ['-scan', '-static'],
    layers: ['-sector', '-rings', '-beam-glow', '-beam', '-halo', '-core'],
  },
  hexagon: { sources: [''], layers: ['-fill', '-edge', '-3d'] },
};

function reserveSpecialVizId(map, effect, requested) {
  let ids = specialVizNamespaces.get(map);
  if (!ids) {
    ids = new Set();
    specialVizNamespaces.set(map, ids);
  }
  const fallback = `geo-${effect}`;
  const { sources, layers } = specialVizResources[effect];
  const loaded = map.isStyleLoaded();
  const inUse = (id) =>
    ids.has(id) ||
    (loaded &&
      (sources.some((suffix) => map.getSource(id + suffix)) ||
        layers.some((suffix) => map.getLayer(id + suffix))));
  let id = requested === undefined ? fallback : requested;
  for (let index = 2; requested === undefined && inUse(id); index++) id = `${fallback}-${index}`;
  if (inUse(id)) throw new Error(`Visualization ID conflict: ${id} already exists.`);
  ids.add(id);
  return { id, release: () => ids.delete(id) };
}

class MapLibreViz extends MapComponent {
  constructor(map, options = {}) {
    super();
    const effect = new.target.effect,
      { data, provider, id, theme, onPick, spec, effectOptions } = optionsFor(effect, options);
    if (provider !== 'maplibre') throw Error(`${effect} needs a verified implementation for ${provider}`);
    if (Object.keys(effectOptions).length) throw Error(`${effect} options must be placed in spec`);
    const settings = { ...spec };
    delete settings.effect;
    for (const key of Object.keys(settings)) {
      if (['data', 'provider', 'id', 'theme', 'onPick', 'onError'].includes(key))
        throw Error(`${key} must be a component option, not a spec field`);
      if (!MAPLIBRE_SPEC_OPTIONS[effect].includes(key)) throw Error(`Unknown ${effect} spec option: ${key}`);
    }
    const Type = new.target.layerType;
    const namespace = reserveSpecialVizId(map, effect, id);
    try {
      this.layer = new Type(map, {
        ...settings,
        provider,
        id: namespace.id,
        data,
        theme,
        onPick: (item) =>
          onPick({
            effect,
            kind: effect === 'flight' ? 'record' : effect === 'hexagon' ? 'aggregate' : 'feature',
            items: [item],
            count: 1,
          }),
      });
    } catch (error) {
      namespace.release();
      throw error;
    }
    this.releaseNamespace = namespace.release;
    this.ready = Promise.resolve(true);
  }
  destroy() {
    try {
      return super.destroy();
    } finally {
      this.releaseNamespace?.();
      this.releaseNamespace = undefined;
    }
  }
}

export class FlightViz extends MapLibreViz {
  static effect = 'flight';
  static layerType = FlightLayer;
  pause() {
    this.layer.pause();
  }
  play() {
    this.layer.play();
  }
}
export class PulseViz extends MapLibreViz {
  static effect = 'pulse';
  static layerType = PulsePointLayer;
  pause() {
    this.layer.pause();
  }
  play() {
    this.layer.play();
  }
}
export class RadarViz extends MapLibreViz {
  static effect = 'radar';
  static layerType = RadarScanLayer;
  pause() {
    this.layer.pause();
  }
  play() {
    this.layer.play();
  }
}
export class HexagonViz extends MapLibreViz {
  static effect = 'hexagon';
  static layerType = HexagonLayer;
  setMode(mode) {
    return this.layer.setMode(mode);
  }
  setCellSize(size) {
    return this.layer.setCellSize(size);
  }
}

export const MAPLIBRE_COMPONENTS = Object.freeze({
  flight: FlightViz,
  pulse: PulseViz,
  radar: RadarViz,
  hexagon: HexagonViz,
});
