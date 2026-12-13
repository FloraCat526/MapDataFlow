import {
  checkGlobeProvider,
  normalizeGlobeFlights,
  normalizeGlobeCountries,
  normalizeGlobePoints,
} from './data.mjs';
import {
  GLOBE_VERSION,
  checkGlobeStyle,
  globeColor,
  globeGroup,
  globePalettes,
  globeRange,
  globeScale,
  validateAccessor,
} from './options.mjs';
import { globeRuntime, disposeSymbols } from './runtime.mjs';
import { prepareGlobeMotion } from './motion.mjs';
import { pointCloud } from './layers/symbols.mjs';
import { drawFlights } from './layers/flight.mjs';
import { drawColumns } from './layers/column.mjs';
import { drawAreas } from './layers/areas.mjs';
import { drawHexagons, globeBins } from './layers/hexagon.mjs';
import { drawHeat } from './layers/heat.mjs';

const globeRiseDefaults = { riseDuration: 1500, riseDelay: 0 };
const globeDefaults = {
  point: {
    altitude: 0.002,
    radius: 3,
    intensity: 1,
    strokeWidth: 0,
    pulse: false,
    duration: 2300,
    pulseRadius: 16,
    rings: 1,
  },
  flight: {
    width: 1.1,
    lineOpacity: 0.55,
    trailGlow: 2.5,
    trail: true,
    trailWidth: 1.7,
    trailLength: 0.18,
    duration: 3000,
    arcScale: 0.24,
    endpoints: true,
    endpointRadius: 1.7,
  },
  column: { ...globeRiseDefaults, height: [0.01, 0.19], radius: 0.38, tipRadius: 0, altitude: 0, sides: 8 },
  region: { height: 0.006, strokeColor: '#17384e', missingColor: '#26384f', scale: 'log' },
  hexagon: {
    ...globeRiseDefaults,
    height: [0.004, 0.13],
    resolution: 2,
    aggregation: 'count',
    gap: 0.09,
    scale: 'sqrt',
  },
  heat: {
    scale: 'sqrt',
    opacity: 0.86,
    altitude: 0.002,
    bandwidth: 3.4,
    intensity: 1.2,
    pickable: false,
  },
};
const globeVariants = {
  bubble: { radius: [1, 15], duration: 3100, breathIntensity: 0.78 },
  pulse: { radius: [2, 9], pulse: true, glow: true, duration: 2200, rings: 2, breathIntensity: 0.88 },
  'heat-surface': { ...globeRiseDefaults, height: 0.12, heightScale: 'linear', sharpness: 1, threshold: 0 },
};

function globeLayerOptions(effect, options) {
  const group = globeGroup(effect);
  const style = {
    colors: globePalettes[effect] ?? globePalettes[group],
    pickable: true,
    opacity: 1,
    scale: 'linear',
    glow: false,
    glowRadius: 9,
    glowIntensity: 0.62,
    falloff: 2.8,
    blend: 'normal',
    ...globeDefaults[group],
    ...globeVariants[effect],
    ...checkGlobeStyle(effect, options.style),
  };
  if (group === 'flight' && style.glow && !style.endpoints) throw Error('Endpoint glow needs endpoints');
  return style;
}

function normalizeLayer(effect, options, input, style) {
  const group = globeGroup(effect);
  if (group === 'flight') return normalizeGlobeFlights(input, options);
  if (group === 'region') return normalizeGlobeCountries(input, options);
  const count =
    group === 'heat' ? options.weight === 'count' : group === 'hexagon' && style.aggregation === 'count';
  if (count && options.valueField) throw Error('Count layers cannot bind a valueField');
  const optional = effect === 'points' || effect === 'pulse';
  return normalizeGlobePoints(input, {
    ...options,
    metric: count ? 'count' : optional ? 'optional' : 'required',
  });
}

// Constant, interval and JS accessor styles share the same final encoders.
function globeEncoder(options, style, scale, effect, original) {
  const { getColor, getRadius, getHeight, getWidth, getIntensity } = options;
  return (row, index) => {
    const t = scale.ratio(row.value);
    const source = original?.get(row);
    const color = getColor ? getColor(row, index, source) : globeColor(style.colors ?? ['#ffffff'], t);
    if (!/^#[a-f\d]{6}$/i.test(color)) throw Error('getColor must return #RRGGBB');
    const result = { color };
    for (const [key, getter] of [
      ['radius', getRadius],
      ['height', getHeight],
      ['width', getWidth],
      ['intensity', getIntensity],
    ]) {
      const range = style[key];
      if (range === undefined) continue;
      const value = getter
        ? getter(row, index, source)
        : effect === 'bubble' && key === 'radius' && Array.isArray(range)
          ? Math.sqrt(
              globeRange(
                range.map((r) => r * r),
                t
              )
            )
          : globeRange(range, t);
      if (getter) validateAccessor(effect, key, value);
      result[key] = value;
    }
    return result;
  };
}

class GlobeLayer {
  constructor(
    globe,
    { provider, id, onPick = () => {}, motion = true, visible = true, style = {}, unit = '', ...options } = {}
  ) {
    checkGlobeProvider(provider);
    if (!globe) throw Error('A Globe.GL instance is required');
    this.effect = this.constructor.effect;
    this.group = globeGroup(this.effect);
    if (
      typeof unit !== 'string' ||
      typeof onPick !== 'function' ||
      typeof visible !== 'boolean' ||
      typeof motion !== 'boolean'
    )
      throw Error('Invalid globe layer options');
    if (id !== undefined && (typeof id !== 'string' || !id.trim())) throw Error('Invalid globe layer ID');
    const accessors = {
      point: ['getColor', 'getRadius', 'getIntensity'],
      flight: ['getColor', 'getWidth'],
      column: ['getColor', 'getRadius', 'getHeight'],
      region: ['getColor', 'getHeight'],
      hexagon: ['getColor', 'getHeight'],
      heat: [],
    };
    const allowed = [
      'filter',
      'valueField',
      'labelField',
      'minValue',
      'maxValue',
      'weight',
      ...accessors[this.group],
    ];
    for (const [key, value] of Object.entries(options)) {
      if (!allowed.includes(key)) throw Error('Unknown globe layer option: ' + key);
      if (key.endsWith('Field') && (typeof value !== 'string' || !value.trim()))
        throw Error('Invalid ' + key);
      if (key.startsWith('get') && typeof value !== 'function') throw Error('Invalid ' + key);
    }
    if (this.group === 'heat') {
      if (options.minValue != null || options.maxValue != null)
        throw Error('Use intensity and scale for heat layers');
      options.weight ??= options.valueField ? 'value' : 'count';
      if (!['count', 'value'].includes(options.weight)) throw Error('Invalid heat weight');
    } else if (options.weight != null) throw Error('weight is only available for heat layers');
    this.globe = globe;
    this.runtime = globeRuntime(globe);
    this.id = id ?? this.effect;
    this.onPick = onPick;
    this.unit = unit;
    this.visible = visible;
    this.motion = motion;
    this.options = { ...options, style: checkGlobeStyle(this.effect, style) };
    this.timeline = { elapsed: 0, phase: 0, last: null, started: false, finished: false };
    this.localPaused = false;
    this.paused = !motion || this.runtime.paused;
    this.destroyed = false;
    this.count = 0;
  }
  setData(input) {
    return this.update(input, this.options);
  }
  setStyle(patch) {
    this.assertActive();
    const style = { ...this.options.style, ...checkGlobeStyle(this.effect, patch) };
    if (this.group === 'flight') {
      if (Object.hasOwn(patch, 'arcScale')) delete style.altitude;
      if (Object.hasOwn(patch, 'altitude')) delete style.arcScale;
    }
    return this.update(this.input, { ...this.options, style });
  }
  assertActive() {
    if (this.destroyed || this.runtime.disposed) throw Error('Globe layer is destroyed');
  }
  update(input, options) {
    this.assertActive();
    const { layers, three, h3 } = this.runtime;
    if (layers.has(this.id) && layers.get(this.id) !== this)
      throw Error('Duplicate globe layer ID: ' + this.id);
    const style = globeLayerOptions(this.effect, options);
    let raw = normalizeLayer(this.effect, options, input, style);
    if (this.group === 'heat' && raw.some((row) => row.value < 0))
      throw Error('Heat weights must be nonnegative');
    // Accessors can read the original feature even after the metric filter changes the row index.
    const source = Array.isArray(input) ? input : (input.features ?? input.routes);
    const original =
      this.group !== 'hexagon' && Object.keys(options).some((key) => key.startsWith('get'))
        ? new Map(raw.map((row, i) => [row, source[i]]))
        : null;
    if (
      this.group === 'flight' &&
      Array.isArray(style.width) &&
      !options.getWidth &&
      raw.some((row) => row.value == null)
    )
      throw Error('Variable route widths require flight weights');
    if (options.filter !== undefined) {
      const f = options.filter;
      if (
        this.group === 'hexagon' ||
        options.weight === 'count' ||
        !f ||
        typeof f !== 'object' ||
        Array.isArray(f) ||
        !Object.keys(f).length ||
        Object.keys(f).some((k) => !['min', 'max'].includes(k) || !Number.isFinite(f[k])) ||
        f.min > f.max
      )
        throw Error('Invalid metric filter');
      raw = raw.filter(
        ({ value }) => value !== null && value >= (f.min ?? -Infinity) && value <= (f.max ?? Infinity)
      );
    }
    if (!raw.length) throw Error('Empty globe layer');
    if (this.group === 'hexagon' && style.scale !== 'linear' && raw.some((r) => r.value < 0))
      throw Error('Nonlinear hexagon scales require nonnegative weights');
    const rows = this.group === 'hexagon' ? globeBins(raw, style, h3) : raw;
    if (this.effect === 'bubble' && rows.some((row) => row.value < 0))
      throw Error('Bubble values must be nonnegative');
    const scale = globeScale(
      rows,
      this.effect === 'bubble' ? { minValue: 0, ...options } : options,
      style.scale
    );
    const encode = globeEncoder(options, style, scale, this.effect, original);
    const packet = this.draw({ rows, style, three, encode });
    const old = this.packet;
    this.options = options;
    this.style = style;
    this.rows = rows;
    this.packet = packet;
    if (!old?.cycle && packet.cycle) this.timeline.last = null;
    this.count = rows.length;
    this.sourceCount = raw.length;
    this.input = input;
    this.minValue = scale.min;
    this.maxValue = scale.max;
    this.valueRange = { min: scale.min, max: scale.max };
    this.categoryColors = packet.categoryColors;
    prepareGlobeMotion(this);
    layers.set(this.id, this);
    this.runtime.refresh(this, old);
    disposeSymbols(old);
    return this;
  }
  setVisible(visible) {
    this.assertActive();
    if (typeof visible !== 'boolean') throw Error('visible must be boolean');
    if (this.visible !== visible) {
      this.timeline.last = null;
      this.visible = visible;
      this.runtime.refresh(this);
    }
    return this;
  }
  pause() {
    this.assertActive();
    this.timeline.last = null;
    this.localPaused = true;
    this.paused = true;
    this.runtime.motion();
    return this;
  }
  play() {
    this.assertActive();
    this.localPaused = false;
    this.paused = !this.motion || this.runtime.paused;
    this.runtime.motion();
    return this;
  }
  pick(row, event) {
    if (!this.destroyed && this.visible && this.style.pickable) this.onPick(row, event, this);
  }
  describe(row) {
    const value =
      row.value == null
        ? this.group === 'region'
          ? '无数据'
          : ''
        : row.value.toLocaleString(undefined, { maximumFractionDigits: 4 }) +
          (this.unit && this.group !== 'heat' ? ' ' + this.unit : '');
    return [row.label, row.category, value].filter(Boolean).join(' · ');
  }
  inspect() {
    return {
      id: this.id,
      rendererOwner: 'third-party',
      provider: 'globe.gl',
      version: GLOBE_VERSION,
      type: this.constructor.name,
      effect: this.effect,
      count: this.count,
      sourceCount: this.sourceCount,
      paused: this.paused,
      visible: this.visible,
      destroyed: this.destroyed,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.paused = true;
    this.visible = false;
    if (this.runtime.layers.get(this.id) === this) {
      this.runtime.layers.delete(this.id);
      this.runtime.refresh(this);
    }
    disposeSymbols(this.packet);
    this.input = this.rows = this.packet = null;
  }
}

class SymbolLayer extends GlobeLayer {
  draw({ rows, style, three, encode }) {
    const symbols = rows.map((row, i) => ({ row, altitude: style.altitude, ...encode(row, i) }));
    const points = pointCloud(this, style, symbols, three);
    const cycle =
      this.motion && (style.pulse || style.breathIntensity)
        ? (t) => {
            points.object.material.uniforms.progress.value = t;
          }
        : null;
    return { custom: [points], cycle };
  }
}
class DensityLayer extends GlobeLayer {
  draw(context) {
    return drawHeat(this, context);
  }
}

export class PointsViz extends SymbolLayer {
  static effect = 'points';
}
export class BubbleViz extends SymbolLayer {
  static effect = 'bubble';
}
export class PulseViz extends SymbolLayer {
  static effect = 'pulse';
}
export class FlightViz extends GlobeLayer {
  static effect = 'flight';
  draw(context) {
    return drawFlights(this, context);
  }
}
export class ColumnViz extends GlobeLayer {
  static effect = 'column';
  draw(context) {
    return drawColumns(this, context);
  }
}
export class HexagonViz extends GlobeLayer {
  static effect = 'hexagon';
  draw(context) {
    return drawHexagons(this, context);
  }
}
export class ChoroplethViz extends GlobeLayer {
  static effect = 'choropleth';
  draw(context) {
    return drawAreas(this, context);
  }
}
export class HeatmapViz extends DensityLayer {
  static effect = 'heatmap';
}
export class HeatSurfaceViz extends DensityLayer {
  static effect = 'heat-surface';
}

export const COMPONENTS = Object.freeze(
  Object.fromEntries(
    [
      PointsViz,
      BubbleViz,
      PulseViz,
      FlightViz,
      ColumnViz,
      HeatmapViz,
      HeatSurfaceViz,
      HexagonViz,
      ChoroplethViz,
    ].map((Type) => [Type.effect, Type])
  )
);

export function createViz(globe, { effect, data, ...options } = {}) {
  if (!Object.hasOwn(COMPONENTS, effect)) throw Error('Unknown globe visualization: ' + effect);
  return new COMPONENTS[effect](globe, options).setData(data);
}
