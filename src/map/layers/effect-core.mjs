import { requireWgs84 } from '../../shared/crs.mjs';
export const fc = (features) => ({ type: 'FeatureCollection', features });
export const point = (coordinates, properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties,
});
export function coordinate(p) {
  if (
    !Array.isArray(p) ||
    p.length < 2 ||
    !p.slice(0, 2).every(Number.isFinite) ||
    Math.abs(p[0]) > 180 ||
    Math.abs(p[1]) > 85
  )
    throw Error('Expected WGS84 [longitude, latitude], latitude within Mercator bounds');
}
export function rgb(c) {
  if (!/^#[0-9a-f]{6}$/i.test(c)) throw Error('Color must be #RRGGBB');
  return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
}
export function filterPredicate(predicate) {
  if (typeof predicate !== 'function') throw Error('Filter must be a function');
  return predicate;
}
export function themeName(theme) {
  if (!['dark', 'light'].includes(theme)) throw Error('Unknown theme');
  return theme;
}
export function pointFeatures(data, label, extra = () => ({})) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features))
    throw Error('Expected Point FeatureCollection');
  requireWgs84(data, { optional: true });
  return data.features.map((f, i) => {
    if (f.geometry?.type !== 'Point') throw Error(`${label} requires points`);
    coordinate(f.geometry.coordinates);
    return point([...f.geometry.coordinates], { ...f.properties, __effectIndex: i, ...extra(i) });
  });
}
export class EffectClock {
  constructor(draw) {
    this.draw = draw;
    this.time = 0;
    this.frame = null;
    this.last = null;
    this.destroyed = false;
    this.media = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.paused = this.media.matches;
    this.visibility = () => this.sync();
    this.motion = () => {
      if (this.media.matches) this.pause();
    };
    document.addEventListener('visibilitychange', this.visibility);
    this.media.addEventListener('change', this.motion);
  }
  sync() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.last = null;
    if (this.destroyed || this.paused || document.hidden) return;
    const tick = (now) => {
      if (this.destroyed || this.paused || document.hidden) return;
      this.time += this.last === null ? 0 : Math.min(100, now - this.last);
      this.last = now;
      this.draw(this.time);
      if (!this.destroyed && !this.paused) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }
  pause() {
    this.paused = true;
    this.sync();
  }
  play() {
    this.paused = false;
    this.sync();
  }
  destroy() {
    this.destroyed = true;
    this.sync();
    document.removeEventListener('visibilitychange', this.visibility);
    this.media.removeEventListener('change', this.motion);
  }
}
export function check(map, provider, id) {
  if (!['maplibre', 'mapbox'].includes(provider))
    throw Error('Use the selected provider’s native or official visualization implementation');
  if (map?.getProjection?.()?.name === 'globe' || map?.getProjection?.()?.type === 'globe')
    throw Error('Use Mercator for map effects');
  if (!map?.isStyleLoaded()) throw Error('Create effects after the GL style loads');
  if (!/^[a-zA-Z][\w-]*$/.test(id)) throw Error('Invalid effect ID');
}
// A replacement style can reuse our IDs. Check source identity and layer ownership
// before drawing, picking, updating, or removing anything in the new style.
let nextEffectOwner = 0;
export class EffectResources {
  constructor(map) {
    this.map = map;
    this.owner = ++nextEffectOwner;
    this.sources = new Map();
    this.layers = [];
  }
  addSource(id, definition) {
    if (this.map.getSource(id)) throw Error('Effect source ID already exists');
    this.map.addSource(id, definition);
    const source = this.map.getSource(id);
    if (!source) throw Error('Failed to add effect source ' + id);
    this.sources.set(id, source);
  }
  addLayer(layer) {
    if (this.map.getLayer(layer.id)) throw Error('Effect layer ID already exists');
    this.map.addLayer({ ...layer, metadata: { mapDataFlowEffect: this.owner } });
    if (!this.ownsLayer(layer.id)) throw Error('Failed to add effect layer ' + layer.id);
    this.layers.push(layer.id);
  }
  ownsLayer(id) {
    return this.map.getLayer(id)?.metadata?.mapDataFlowEffect === this.owner;
  }
  current() {
    for (const [id, source] of this.sources) if (this.map.getSource(id) !== source) return false;
    return this.layers.every((id) => this.ownsLayer(id));
  }
  clear() {
    for (const id of this.layers.reverse()) if (this.ownsLayer(id)) this.map.removeLayer(id);
    for (const [id, source] of this.sources) if (this.map.getSource(id) === source) this.map.removeSource(id);
  }
}

export function metricScale(x, scale) {
  if (scale === 'sqrt') return Math.sqrt(x);
  if (scale === 'log') return Math.log1p(9 * x) / Math.LN10;
  return x;
}
export function unscaleMetric(x, scale) {
  if (scale === 'sqrt') return x * x;
  if (scale === 'log') return Math.expm1(x * Math.LN10) / 9;
  return x;
}
export function rampExpression(colors, maximum, theme, scale) {
  const stops = colors ?? [theme === 'light' ? '#c5e6fd' : '#164e63', '#21c9df', '#686af1', '#f678a0'];
  return [
    'case',
    ['==', ['get', 'value'], null],
    theme === 'light' ? '#94a3b8' : '#64748b',
    [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'value'], 0],
      ...stops.flatMap((color, i) => [(maximum || 1) * unscaleMetric(i / (stops.length - 1), scale), color]),
    ],
  ];
}

export function animateHeight(duration, draw) {
  const media = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (!duration || media?.matches || !globalThis.requestAnimationFrame || globalThis.document?.hidden) {
    draw(1);
    return () => {};
  }
  let frame,
    start,
    stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    globalThis.cancelAnimationFrame?.(frame);
    media?.removeEventListener?.('change', finish);
    globalThis.document?.removeEventListener?.('visibilitychange', finish);
  };
  const finish = () => {
    stop();
    draw(1);
  };
  const tick = (now) => {
    if (stopped) return;
    start ??= now;
    const t = Math.min(1, (now - start) / duration);
    if (t === 1) return finish();
    draw(1 - (1 - t) ** 3);
    frame = requestAnimationFrame(tick);
  };
  draw(0);
  media?.addEventListener?.('change', finish);
  globalThis.document?.addEventListener?.('visibilitychange', finish);
  frame = requestAnimationFrame(tick);
  return stop;
}
