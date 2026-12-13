import { requireWgs84 } from '../../shared/crs.mjs';
import {
  check,
  coordinate,
  EffectClock,
  EffectResources,
  fc,
  filterPredicate,
  point,
  themeName,
} from './effect-core.mjs';

function timestamp(value) {
  if (Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000000) return value;
  if (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  ) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw Error('Track time must be UTC milliseconds or ISO 8601 with a timezone');
}

function pathVertices(coords) {
  if (!Array.isArray(coords) || coords.length < 2) throw Error('A path needs at least two vertices');
  for (let i = 0; i < coords.length; i++) {
    coordinate(coords[i]);
    if (i && Math.abs(coords[i][0] - coords[i - 1][0]) > 180) throw Error('Split paths at the antimeridian');
  }
}

export function preparePaths(data, { effect, timeField, trackField }) {
  requireWgs84(data, { optional: true });
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features))
    throw Error('Expected a FeatureCollection');
  const tracks = [],
    groups = new Map();
  const sampled = effect === 'track' && data.features[0]?.geometry?.type === 'Point';
  let start = Infinity,
    end = -Infinity;
  data.features.forEach((row, index) => {
    const { type, coordinates } = row.geometry ?? {},
      props = row.properties ?? {};
    if (sampled) {
      const key = props[trackField];
      if (
        type !== 'Point' ||
        !trackField ||
        !((typeof key === 'string' && key.trim()) || Number.isFinite(key))
      )
        throw Error('Point tracks need an explicit entity field');
      coordinate(coordinates);
      const time = timestamp(timeField ? props[timeField] : props.__viz?.time);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ index, coord: coordinates, time });
      return;
    }
    if (type !== 'LineString' && !(effect === 'flow' && type === 'MultiLineString'))
      throw Error('Expected a LineString');
    if (type === 'MultiLineString') {
      if (!Array.isArray(coordinates) || !coordinates.length) throw Error('Empty path');
      coordinates.forEach(pathVertices);
    } else pathVertices(coordinates);
    if (effect === 'flow') return;
    const values = props[timeField ?? 'timestamps'];
    if (!Array.isArray(values) || values.length !== coordinates.length)
      throw Error('Every track vertex needs a timestamp');
    tracks.push(coordinates.map((coord, i) => ({ index, coord, time: timestamp(values[i]) })));
  });
  for (const group of groups.values()) tracks.push(group.sort((a, b) => a.time - b.time));
  for (const vertices of tracks) {
    if (sampled) pathVertices(vertices.map((v) => v.coord));
    for (let i = 1; i < vertices.length; i++)
      if (vertices[i].time <= vertices[i - 1].time)
        throw Error('Track timestamps must increase strictly within each entity');
    start = Math.min(start, vertices[0].time);
    end = Math.max(end, vertices.at(-1).time);
  }
  return { rows: data.features, tracks, start: tracks.length ? start : 0, end: tracks.length ? end : 0 };
}

// Break at gaps and filtered observations. Never connect different entities across a missing interval.
function visiblePaths(input, predicate, maxGap) {
  const ids = new Set();
  input.rows.forEach((row, i) => {
    if (predicate(row)) ids.add(i);
  });
  const paths = [],
    segments = [];
  if (!input.tracks.length) {
    for (const index of ids)
      paths.push({ type: 'Feature', properties: { index }, geometry: input.rows[index].geometry });
  }
  for (const track of input.tracks) {
    let current = [];
    const flush = () => {
      if (current.length >= 2) {
        segments.push(current);
        paths.push({
          type: 'Feature',
          properties: { index: current[0].index },
          geometry: { type: 'LineString', coordinates: current.map((v) => v.coord) },
        });
      }
      current = [];
    };
    for (const sample of track) {
      if (!ids.has(sample.index) || (current.length && sample.time - current.at(-1).time > maxGap)) flush();
      if (ids.has(sample.index)) current.push(sample);
    }
    flush();
  }
  return { paths: fc(paths), segments, count: ids.size };
}

export function trackPosition(samples, time) {
  if (time < samples[0].time || time > samples.at(-1).time) return null;
  let left = 0,
    right = samples.length - 1;
  while (right - left > 1) {
    const middle = (left + right) >> 1;
    if (samples[middle].time <= time) left = middle;
    else right = middle;
  }
  const a = samples[left],
    b = samples[right],
    t = (time - a.time) / (b.time - a.time);
  return point(
    [0, 1].map((axis) => a.coord[axis] + (b.coord[axis] - a.coord[axis]) * t),
    {
      index: t < 0.5 ? a.index : b.index,
      time: Math.round(time),
    }
  );
}

export class PathMotionLayer {
  constructor(map, options) {
    const { provider, id, theme, onPick, data, ...settings } = options;
    const { effect } = settings;
    check(map, provider, id);
    this.map = map;
    this.id = id;
    this.effect = effect;
    this.provider = provider;
    this.theme = themeName(theme);
    this.options = settings;
    this.track = effect === 'track';
    this.duration = options.duration ?? (this.track ? 16000 : 4000);
    this.loop = options.loop ?? true;
    this.resources = new EffectResources(map);
    this.predicate = () => true;
    this.destroyed = false;
    this.input = preparePaths(structuredClone(data), options);
    this.visible = visiblePaths(this.input, this.predicate, options.maxGap ?? Infinity);
    this.lineId = id + '-base';
    this.headId = id + '-head';
    this.lineWidth = options.lineWidth ?? 2.5;
    try {
      this.resources.addSource(id, { type: 'geojson', data: this.visible.paths, lineMetrics: !this.track });
      this.resources.addLayer({
        id: this.lineId,
        type: 'line',
        source: id,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': this.base(),
          'line-width': this.lineWidth,
          'line-opacity': options.opacity ?? 0.58,
        },
      });
      if (this.track) {
        this.resources.addSource(this.headId, { type: 'geojson', data: fc([]) });
        this.resources.addLayer({
          id: id + '-aura',
          type: 'circle',
          source: this.headId,
          paint: {
            'circle-color': this.ink(),
            'circle-radius': (options.radius ?? 5) * 3,
            'circle-blur': 0.85,
            'circle-opacity': 0.48,
          },
        });
        this.resources.addLayer({
          id: this.headId,
          type: 'circle',
          source: this.headId,
          paint: {
            'circle-color': this.ink(),
            'circle-radius': options.radius ?? 5,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1.5,
          },
        });
      } else
        this.resources.addLayer({
          id: this.headId,
          type: 'line',
          source: id,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-width': this.lineWidth + 0.75, 'line-gradient': this.gradient(0) },
        });
      this.clock = new EffectClock((t) => this.draw(t));
      this.draw(0, true);
      this.click = (e) => {
        if (this.destroyed || !this.resources.current()) return;
        const hit = map.queryRenderedFeatures(e.point, { layers: [this.headId, this.lineId] })[0];
        const item = this.input.rows[hit?.properties?.index];
        if (item) onPick(item);
      };
      this.remove = () => this.destroy();
      map.on('click', this.click);
      map.on('remove', this.remove);
      this.clock.sync();
    } catch (error) {
      this.destroy();
      throw error;
    }
  }
  ink() {
    return this.options.color ?? (this.theme === 'dark' ? '#7df9ff' : '#0759be');
  }
  base() {
    return this.options.baseColor ?? (this.theme === 'dark' ? '#5279b0' : '#8da6bf');
  }
  gradient(t) {
    const tail = this.options.trailLength ?? 0.29;
    // A cyclic ramp keeps a single highlight moving in the direction of the input vertices.
    return [
      'interpolate',
      ['linear'],
      ['%', ['+', ['line-progress'], 1 - t], 1],
      0,
      'rgba(0,0,0,0)',
      ...(tail === 1 ? [] : [1 - tail, 'rgba(0,0,0,0)']),
      1 - tail * 0.14,
      this.ink(),
      1,
      '#ffffff',
    ];
  }
  draw(t, force = false) {
    if (
      this.destroyed ||
      !this.resources.current() ||
      (!force && t - this.lastDraw < 32 && (this.loop || t < this.duration))
    )
      return;
    this.lastDraw = t;
    const progress = !this.loop && t >= this.duration ? 1 : (t % this.duration) / this.duration;
    if (this.track) {
      this.progress = force && t === this.duration ? 1 : progress;
      this.time = this.input.start + (this.input.end - this.input.start) * this.progress;
      const positions = this.visible.segments.map((s) => trackPosition(s, this.time)).filter(Boolean);
      this.map.getSource(this.headId).setData(fc(positions));
    } else this.map.setPaintProperty(this.headId, 'line-gradient', this.gradient(progress));
    if (!this.loop && progress === 1) this.pause();
  }
  update(input, predicate) {
    const visible = visiblePaths(input, predicate, this.options.maxGap ?? Infinity);
    this.map.getSource(this.id).setData(visible.paths);
    Object.assign(this, { visible, input, predicate });
    this.draw(this.clock.time, true);
    return visible.count;
  }
  setData(data) {
    if (!this.destroyed && this.resources.current())
      return this.update(preparePaths(structuredClone(data), this.options), this.predicate);
  }
  setFilter(predicate = () => true) {
    if (!this.destroyed && this.resources.current())
      return this.update(this.input, filterPredicate(predicate));
  }
  setTheme(theme) {
    if (this.destroyed || !this.resources.current()) return;
    this.theme = themeName(theme);
    this.map.setPaintProperty(this.lineId, 'line-color', this.base());
    if (this.track)
      for (const id of [this.headId, this.id + '-aura'])
        this.map.setPaintProperty(id, 'circle-color', this.ink());
    this.draw(this.clock.time, true);
  }
  seek(progress) {
    if (!this.track || !Number.isFinite(progress) || progress < 0 || progress > 1)
      throw Error('Track progress must be in [0,1]');
    if (this.destroyed || !this.resources.current()) return;
    this.clock.time = progress * this.duration;
    this.clock.last = null;
    this.draw(this.clock.time, true);
  }
  pause() {
    this.clock.pause();
  }
  play() {
    if (!this.destroyed) {
      if (!this.loop && this.progress === 1) this.seek(0);
      this.clock.play();
    }
  }
  inspect() {
    return {
      id: this.id,
      effect: this.effect,
      provider: this.provider,
      rendererOwner: 'provider-native',
      count: this.visible.count,
      paused: this.clock.paused,
      destroyed: this.destroyed,
      duration: this.duration,
      ...(this.track
        ? {
            progress: this.progress,
            time: this.time,
            start: this.input.start,
            end: this.input.end,
            segments: this.visible.segments.length,
          }
        : {}),
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clock?.destroy();
    if (this.click) this.map.off('click', this.click);
    if (this.remove) this.map.off('remove', this.remove);
    this.resources.clear();
  }
}
