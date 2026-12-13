import { optionsFor, MapComponent } from './component.mjs';
import { validateMapOptions } from './options.mjs';
import { FlightLayer, PulsePointLayer, RadarScanLayer } from './layers/signals.mjs';
import { CellLayer } from './layers/cells.mjs';
import { PathMotionLayer } from './layers/paths.mjs';
import { HeatSurfaceLayer } from './layers/heat-surface.mjs';

const specialVizNamespaces = new WeakMap();
const cellIds = { sources: [''], layers: ['-fill', '-edge', '-3d'] };
const specialVizResources = {
  flow: { sources: [''], layers: ['-head', '-base'] },
  track: { sources: ['', '-head'], layers: ['-head', '-base', '-aura'] },
  column: cellIds,
  grid: cellIds,
  'heat-surface': { sources: [], layers: [''] },
  flight: { sources: [], layers: [] },
  pulse: { sources: [''], layers: ['-halo', '-core'] },
  radar: {
    sources: ['-scan', '-static'],
    layers: ['-sector', '-rings', '-beam-glow', '-beam', '-halo', '-core'],
  },
  hexagon: cellIds,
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

class GlEffect extends MapComponent {
  constructor(map, options = {}) {
    super();
    const effect = new.target.effect,
      { data, provider, id, theme, onPick, spec, effectOptions } = optionsFor(effect, options);
    if (!['maplibre', 'mapbox'].includes(provider))
      throw Error(`${effect} needs a verified implementation for ${provider}`);
    if (Object.keys(effectOptions).length) throw Error(`${effect} options must be placed in spec`);
    const settings = { ...spec };
    delete settings.effect;
    validateMapOptions(effect, settings, true);
    const Type = new.target.layerType;
    const namespace = reserveSpecialVizId(map, effect, id);
    try {
      this.layer = new Type(map, {
        ...settings,
        effect,
        provider,
        id: namespace.id,
        data,
        theme,
        onPick: (item) =>
          onPick({
            effect,
            kind:
              effect === 'flight'
                ? 'record'
                : ['hexagon', 'grid', 'heat-surface'].includes(effect)
                  ? 'aggregate'
                  : 'feature',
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

class MovingViz extends GlEffect {
  pause() {
    this.layer.pause();
  }
  play() {
    this.layer.play();
  }
}
export class FlightViz extends MovingViz {
  static effect = 'flight';
  static layerType = FlightLayer;
}
export class PulseViz extends MovingViz {
  static effect = 'pulse';
  static layerType = PulsePointLayer;
}
export class RadarViz extends MovingViz {
  static effect = 'radar';
  static layerType = RadarScanLayer;
}
export class FlowViz extends MovingViz {
  static effect = 'flow';
  static layerType = PathMotionLayer;
}
export class TrackViz extends MovingViz {
  static effect = 'track';
  static layerType = PathMotionLayer;
  seek(progress) {
    this.layer.seek(progress);
  }
}
export class HeatSurfaceViz extends GlEffect {
  static effect = 'heat-surface';
  static layerType = HeatSurfaceLayer;
}
export class ColumnViz extends GlEffect {
  static effect = 'column';
  static layerType = CellLayer;
}
class BinViz extends GlEffect {
  static layerType = CellLayer;
  setMode(mode) {
    this.layer.setMode(mode);
  }
  setCellSize(size) {
    this.layer.setCellSize(size);
  }
}
export class HexagonViz extends BinViz {
  static effect = 'hexagon';
}
export class GridViz extends BinViz {
  static effect = 'grid';
}

export const GL_EFFECTS = Object.freeze({
  flight: FlightViz,
  pulse: PulseViz,
  radar: RadarViz,
  hexagon: HexagonViz,
  grid: GridViz,
  column: ColumnViz,
  'heat-surface': HeatSurfaceViz,
  flow: FlowViz,
  track: TrackViz,
});
