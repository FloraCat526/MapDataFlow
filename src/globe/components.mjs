import {
  checkGlobeProvider,
  normalizeGlobeFlights,
  normalizeGlobeCountries,
  normalizeGlobeSpikes,
} from './data.mjs';
import { GLOBE_VERSION } from './view.mjs';

export const GLOBE_POPULATION_COLORS = Object.freeze(['#345d79', '#f1c871', '#ee7255']);
export const GLOBE_SPIKE_COLORS = Object.freeze(['#90ddf5', '#ffad7b', '#ff5d67']);

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const alpha = (hex, value) => `rgba(${hexToRgb(hex).join(',')},${value})`;
const mix = (from, to, t) => {
  const a = hexToRgb(from),
    b = hexToRgb(to),
    x = Math.max(0, Math.min(1, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * x)).join(',')})`;
};

// Globe.GL has one dataset per channel. Only its current owner may clear it.
const globeDataOwners = new WeakMap();

class GlobeLayer {
  constructor(globe, { provider, onPick = () => {}, motion = true } = {}) {
    checkGlobeProvider(provider);
    if (!globe) throw Error('A Globe.GL instance is required');
    this.globe = globe;
    this.onPick = onPick;
    this.motion = motion;
    this.paused = !motion;
    this.count = 0;
  }
  pause() {
    this.paused = true;
    this.globe.controls().autoRotate = false;
    this.updateMotion?.();
  }
  play() {
    if (!this.motion) return;
    this.paused = false;
    this.globe.controls().autoRotate = true;
    this.updateMotion?.();
  }
  inspect() {
    return {
      rendererOwner: 'third-party',
      provider: 'globe.gl',
      version: GLOBE_VERSION,
      type: this.constructor.name,
      count: this.count,
      paused: this.paused,
    };
  }
  setRenderData(channel, data) {
    this.globe[channel](data);
    let owners = globeDataOwners.get(this.globe);
    if (!owners) {
      owners = new Map();
      globeDataOwners.set(this.globe, owners);
    } else if (owners.size === 0) {
      // The last destroy stopped rotation. Honor the first replacement's motion setting.
      this.globe.controls().autoRotate = !this.paused;
    }
    owners.set(channel, this);
  }
  ownsRenderData(channel) {
    return globeDataOwners.get(this.globe)?.get(channel) === this;
  }
  destroy() {
    this.paused = true;
    const owners = globeDataOwners.get(this.globe);
    if (!owners) return;
    let released = false;
    for (const [channel, owner] of owners) {
      if (owner !== this) continue;
      this.globe[channel]([]);
      owners.delete(channel);
      released = true;
    }
    if (released && owners.size === 0) this.globe.controls().autoRotate = false;
  }
}

const ROUTE_COLORS = {
  Asia: '#f8c96b',
  Europe: '#a898ff',
  Africa: '#62d9c1',
  Oceania: '#58c9f5',
  Americas: '#fa8caa',
  Other: '#b6c7d8',
};
const EXTRA_ROUTE_COLORS = [
  '#6ee7b7',
  '#fda4af',
  '#93c5fd',
  '#fcd34d',
  '#c4b5fd',
  '#67e8f9',
  '#fdba74',
  '#a3e635',
  '#f9a8d4',
  '#86efac',
  '#a5b4fc',
  '#fbbf24',
];
export class FlightViz extends GlobeLayer {
  setData(input) {
    const rows = normalizeGlobeFlights(input);
    this.rows = rows;
    this.count = rows.length;
    const categories = [...new Set(rows.map((row) => row.category))].sort((a, b) => a.localeCompare(b));
    this.categoryColors = new Map(
      categories.map((category, index) => [
        category,
        ROUTE_COLORS[category] ?? EXTRA_ROUTE_COLORS[index % EXTRA_ROUTE_COLORS.length],
      ])
    );
    const origin = rows[0]?.source;
    const endpoints = new Map();
    for (const row of rows)
      endpoints.set(row.target.join(','), {
        lat: row.target[1],
        lng: row.target[0],
        label: row.label,
        category: row.category,
        row,
      });
    if (origin)
      endpoints.set(origin.join(','), {
        lat: origin[1],
        lng: origin[0],
        label: 'Origin',
        category: 'Origin',
      });
    this.hoveredId = null;
    this.arcColor = (d) =>
      alpha(
        this.categoryColors.get(d.row.category) ?? ROUTE_COLORS.Other,
        this.hoveredId && d.row.id !== this.hoveredId ? 0.1 : d.flow ? 0.98 : this.hoveredId ? 0.85 : 0.4
      );
    this.pointColor = (d) =>
      d.category === 'Origin'
        ? '#fff4c2'
        : this.hoveredId === d.row?.id
          ? '#ffffff'
          : (this.categoryColors.get(d.category) ?? ROUTE_COLORS.Other);
    const highlight = (id) => {
      if (this.hoveredId === id) return;
      this.hoveredId = id;
      if (this.ownsRenderData('arcsData')) this.globe.arcColor(this.arcColor);
      if (this.ownsRenderData('pointsData')) this.globe.pointColor(this.pointColor);
    };
    this.globe
      .arcStartLat((d) => d.row.source[1])
      .arcStartLng((d) => d.row.source[0])
      .arcEndLat((d) => d.row.target[1])
      .arcEndLng((d) => d.row.target[0])
      .arcColor(this.arcColor)
      .arcCurveResolution(48)
      .arcCircularResolution(6)
      .arcAltitudeAutoScale(0.38)
      .arcStroke((d) => (d.flow ? 0.09 : 0.105))
      .arcDashLength((d) => (d.flow ? 0.17 : 1))
      .arcDashGap((d) => (d.flow ? 0.83 : 0))
      .arcDashInitialGap((d) => (d.flow ? d.phase : 0))
      .arcLabel((d) => escapeHtml(`${d.row.label} · ${d.row.category}`))
      .onArcClick((d) => this.onPick(d.row))
      .onArcHover((d) => highlight(d?.row?.id ?? null))
      .pointLat((d) => d.lat)
      .pointLng((d) => d.lng)
      .pointAltitude(0.002)
      .pointRadius((d) => (d.category === 'Origin' ? 0.42 : 0.25))
      .pointResolution(10)
      .pointColor(this.pointColor)
      .pointLabel((d) => escapeHtml(d.label))
      .onPointClick((d) => this.onPick(d.row ?? { label: d.label, category: d.category }))
      .onPointHover((d) => highlight(d?.row?.id ?? null))
      .pointsTransitionDuration(this.motion ? 650 : 0);
    this.setRenderData('pointsData', [...endpoints.values()]);
    this.setRenderData(
      'arcsData',
      rows.flatMap((row, index) => [
        { row, flow: false, phase: 0 },
        { row, flow: true, phase: (index * 0.61803398875) % 1 },
      ])
    );
    this.updateMotion();
    return this;
  }
  updateMotion() {
    if (this.ownsRenderData('arcsData'))
      this.globe.arcDashAnimateTime((d) => (d.flow && !this.paused ? 3000 : 0));
  }
}

export class ChoroplethViz extends GlobeLayer {
  setData(input) {
    const rows = normalizeGlobeCountries(input);
    this.count = rows.length;
    const values = rows.map((d) => d.value).filter((v) => Number.isFinite(v) && v > 0);
    const lo = values.length ? Math.log10(1 + Math.min(...values)) : 0,
      hi = values.length ? Math.log10(1 + Math.max(...values)) : 1;
    this.valueRange = {
      min: values.length ? Math.min(...values) : 0,
      max: values.length ? Math.max(...values) : 0,
    };
    const ratio = (d) => (Math.log10(1 + Math.max(0, d.value)) - lo) / (hi - lo || 1);
    let hovered = null;
    this.globe
      .polygonGeoJsonGeometry((d) => d.geometry)
      .polygonAltitude(0.006)
      .polygonStrokeColor('#17384e')
      .polygonCapColor((d) => {
        if (d.value === null) return '#26384f';
        const x = ratio(d);
        return x < 0.7
          ? mix(GLOBE_POPULATION_COLORS[0], GLOBE_POPULATION_COLORS[1], x / 0.7)
          : mix(GLOBE_POPULATION_COLORS[1], GLOBE_POPULATION_COLORS[2], (x - 0.7) / 0.3);
      })
      .polygonSideColor((d) => (d.value === null ? '#1c293d' : mix('#25445c', '#a6533c', ratio(d))))
      .polygonLabel((d) =>
        escapeHtml(`${d.label}: ${d.value === null ? '无数据' : d.value.toLocaleString()}`)
      )
      .onPolygonClick((d) => this.onPick(d))
      .onPolygonHover((d) => {
        if (!this.ownsRenderData('polygonsData') || hovered === d) return;
        hovered = d;
        this.globe.polygonStrokeColor((row) => (row === hovered ? '#eff8ff' : '#17384e'));
      })
      .polygonsTransitionDuration(this.motion ? 650 : 0);
    this.setRenderData('polygonsData', rows);
    return this;
  }
}

export class SpikesViz extends GlobeLayer {
  constructor(globe, options = {}) {
    super(globe, options);
    this.bounds = { min: options.minValue, max: options.maxValue };
    this.unit = String(options.unit ?? '');
    if (
      (this.bounds.min !== undefined && !Number.isFinite(this.bounds.min)) ||
      (this.bounds.max !== undefined && !Number.isFinite(this.bounds.max)) ||
      (this.bounds.min !== undefined && this.bounds.max !== undefined && this.bounds.min >= this.bounds.max)
    )
      throw Error('Spike metric range must increase');
  }
  setData(input) {
    const rows = normalizeGlobeSpikes(input);
    this.count = rows.length;
    this.minValue = this.bounds.min ?? Math.min(...rows.map((d) => d.value));
    this.maxValue = this.bounds.max ?? Math.max(...rows.map((d) => d.value));
    if (this.maxValue <= this.minValue) {
      const delta = Math.max(1, Math.abs(this.minValue) * 0.1);
      this.minValue -= delta;
      this.maxValue += delta;
    }
    const span = this.maxValue - this.minValue,
      ratio = (d) => Math.max(0, Math.min(1, (d.value - this.minValue) / span));
    let hovered = null;
    const color = (d) => {
      if (d === hovered) return '#fff5df';
      const x = ratio(d);
      return x < 0.55
        ? mix(GLOBE_SPIKE_COLORS[0], GLOBE_SPIKE_COLORS[1], x / 0.55)
        : mix(GLOBE_SPIKE_COLORS[1], GLOBE_SPIKE_COLORS[2], (x - 0.55) / 0.45);
    };
    this.globe
      .pointLat((d) => d.lat)
      .pointLng((d) => d.lng)
      .pointAltitude((d) => 0.014 + Math.pow(ratio(d), 1.4) * 0.16)
      .pointRadius((d) => 0.17 + 0.1 * ratio(d))
      .pointResolution(8)
      .pointColor(color)
      .pointLabel((d) =>
        escapeHtml(
          `${d.label} · ${d.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}${this.unit ? ` ${this.unit}` : ''}`
        )
      )
      .onPointClick((d) => this.onPick(d))
      .onPointHover((d) => {
        if (!this.ownsRenderData('pointsData') || hovered === d) return;
        hovered = d;
        this.globe.pointColor(color);
      })
      .pointsTransitionDuration(this.motion ? 650 : 0);
    this.setRenderData('pointsData', rows);
    return this;
  }
}

export const COMPONENTS = Object.freeze({
  flight: FlightViz,
  choropleth: ChoroplethViz,
  spikes: SpikesViz,
});

export function createViz(globe, { effect, data, ...options } = {}) {
  const Component = Object.hasOwn(COMPONENTS, effect) ? COMPONENTS[effect] : null;
  if (!Component) throw new Error(`Unknown globe visualization: ${effect}`);
  return new Component(globe, options).setData(data);
}
