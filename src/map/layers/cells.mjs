import { requireWgs84 } from '../../shared/crs.mjs';
import {
  fc,
  coordinate,
  filterPredicate,
  themeName,
  check,
  EffectResources,
  animateHeight,
  rampExpression,
} from './effect-core.mjs';
// Columns preserve point identity. Bins are anchored in a local metric projection.
function pointColumns(rows, { radiusMeters, sides, valueField }) {
  const features = [];
  let missing = 0;
  rows.forEach((feature, index) => {
    const props = feature.properties ?? {};
    const value = valueField ? props[valueField] : props.__viz?.value;
    if (value == null) {
      missing++;
      return;
    }
    if (!Number.isFinite(value) || value < 0) throw Error('Columns require a nonnegative metric');
    const [lng, lat] = feature.geometry.coordinates;
    const dy = radiusMeters / 111195.08,
      dx = dy / Math.cos((lat * Math.PI) / 180);
    const ring = Array.from({ length: sides }, (_, i) => {
      const a = ((i + 0.5) * 2 * Math.PI) / sides;
      const p = [lng + dx * Math.cos(a), lat + dy * Math.sin(a)];
      coordinate(p);
      return p;
    });
    ring.push([...ring[0]]);
    features.push({
      type: 'Feature',
      id: String(index),
      properties: { value, index },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  });
  return { ...fc(features), metadata: { inputCount: rows.length, missingCount: missing } };
}
export function aggregateCells(
  data,
  {
    cellSize = 500,
    aggregation = 'count',
    valueField,
    origin,
    effect = 'hexagon',
    radiusMeters = 120,
    sides = 16,
  } = {}
) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features))
    throw Error('Expected Point FeatureCollection');
  requireWgs84(data, { optional: true });
  if (!Number.isFinite(cellSize) || cellSize < 10 || cellSize > 50000)
    throw Error('cellSize must be a cell side length in metres from 10 to 50000');
  if (!['count', 'sum', 'mean'].includes(aggregation) || (aggregation !== 'count' && !valueField))
    throw Error('Choose count, sum or mean; metrics require valueField');
  const rows = data.features;
  rows.forEach((f) => {
    if (f.geometry?.type !== 'Point') throw Error('CellLayer requires points');
    coordinate(f.geometry.coordinates);
  });
  if (effect === 'column') return pointColumns(rows, { radiusMeters, sides, valueField });
  const grid = effect === 'grid';
  origin =
    origin ??
    (rows.length
      ? [
          rows.reduce((n, f) => n + f.geometry.coordinates[0], 0) / rows.length,
          rows.reduce((n, f) => n + f.geometry.coordinates[1], 0) / rows.length,
        ]
      : [0, 0]);
  coordinate(origin);
  if (Math.abs(origin[1]) > 75) throw Error('Cells require a regional dataset below 75 degrees latitude');
  const rad = Math.PI / 180,
    R = 6371008.8,
    k = R * rad,
    cos = Math.cos(origin[1] * rad),
    bins = new Map();
  const inverse = (x, y) => [origin[0] + x / (k * cos), origin[1] + y / k];
  for (const f of rows) {
    const [lng, lat] = f.geometry.coordinates,
      x = (lng - origin[0]) * k * cos,
      y = (lat - origin[1]) * k;
    if (Math.abs(lng - origin[0]) > 180 || Math.hypot(x, y) > 500000)
      throw Error(
        'Cells support regional data within 500 km of origin; split global or antimeridian data first'
      );
    const q = ((Math.sqrt(3) / 3) * x - y / 3) / cellSize,
      r = (2 * y) / (3 * cellSize),
      z = -q - r;
    let a = Math.round(q),
      b = Math.round(r),
      c = Math.round(z);
    const da = Math.abs(a - q),
      db = Math.abs(b - r),
      dc = Math.abs(c - z);
    if (da > db && da > dc) a = -b - c;
    else if (db > dc) b = -a - c;
    if (grid) {
      a = Math.floor(x / cellSize + 0.5);
      b = Math.floor(y / cellSize + 0.5);
    }
    const id = `${a}:${b}`;
    if (!bins.has(id)) bins.set(id, { id, q: a, r: b, count: 0, validCount: 0, missingCount: 0, sum: 0 });
    const bin = bins.get(id),
      v = f.properties?.[valueField];
    bin.count++;
    if (aggregation !== 'count') {
      if (v == null) {
        bin.missingCount++;
        continue;
      }
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
        throw Error('Cell metrics must be finite nonnegative numbers or null');
      bin.sum += v;
      bin.validCount++;
      if (!Number.isFinite(bin.sum)) throw Error('Metric sum overflow');
    }
  }
  const features = [...bins.values()].map((b) => {
    const x = cellSize * Math.sqrt(3) * (b.q + b.r / 2),
      y = cellSize * 1.5 * b.r;
    const ring = grid
      ? [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([u, v]) => inverse((b.q + u / 2) * cellSize, (b.r + v / 2) * cellSize))
      : Array.from({ length: 6 }, (_, i) => {
          const t = (i * 60 - 30) * rad;
          return inverse(x + cellSize * Math.cos(t), y + cellSize * Math.sin(t));
        });
    ring.push([...ring[0]]);
    if (ring.some((p) => Math.abs(p[0]) > 180 || Math.abs(p[1]) > 85))
      throw Error('Cell crosses supported map bounds');
    const value =
      aggregation === 'count'
        ? b.count
        : b.validCount
          ? aggregation === 'sum'
            ? b.sum
            : b.sum / b.validCount
          : null;
    return {
      type: 'Feature',
      id: b.id,
      properties: { ...b, value },
      geometry: { type: 'Polygon', coordinates: [ring] },
    };
  });
  return {
    ...fc(features),
    metadata: {
      origin: [...origin],
      cellSize,
      aggregation,
      valueField,
      projection: 'local-equirectangular',
      inputCount: rows.length,
    },
  };
}

export class CellLayer {
  constructor(
    map,
    {
      provider = 'maplibre',
      id = 'geo-hexagons',
      data = fc([]),
      cellSize = 500,
      aggregation = 'count',
      valueField,
      effect = 'hexagon',
      colors,
      scale = 'linear',
      opacity = 0.88,
      introDuration = 850,
      radiusMeters = 120,
      sides = 16,
      mode = effect === 'column' ? '3d' : 'flat',
      heightScale = 10,
      theme = 'dark',
      onPick = () => {},
    } = {}
  ) {
    check(map, provider, id);
    if (
      !['flat', '3d'].includes(mode) ||
      !['dark', 'light'].includes(theme) ||
      !Number.isFinite(heightScale) ||
      heightScale <= 0
    )
      throw Error('Invalid cell mode, theme or heightScale');
    this.provider = provider;
    this.effect = effect;
    this.colors = colors?.slice();
    this.scale = scale;
    this.introDuration = introDuration;
    this.map = map;
    this.id = id;
    this.mode = mode;
    this.theme = theme;
    this.heightScale = heightScale;
    this.options = { cellSize, aggregation, valueField, effect, radiusMeters, sides };
    this.onPick = onPick;
    this.predicate = () => true;
    this.destroyed = false;
    this.layerIds = [id + '-fill', id + '-edge', id + '-3d'];
    if (map.getSource(id) || this.layerIds.some((x) => map.getLayer(x)))
      throw Error('Effect ID already exists');
    this.data = structuredClone(data);
    const full = aggregateCells(this.data, this.options);
    this.origin = full.metadata.origin;
    this.filtered = this.data.features;
    this.assertValue(full);
    this.maximum = this.domainMaximum(full, this.data);
    this.resources = new EffectResources(map);
    try {
      this.resources.addSource(id, { type: 'geojson', data: full });
      this.resources.addLayer({
        id: this.layerIds[0],
        type: 'fill',
        source: id,
        paint: { 'fill-color': this.color(), 'fill-opacity': 0.82 },
      });
      this.resources.addLayer({
        id: this.layerIds[1],
        type: 'line',
        source: id,
        paint: { 'line-color': theme === 'light' ? '#ffffff' : '#142a40', 'line-width': 0.7 },
      });
      this.resources.addLayer({
        id: this.layerIds[2],
        type: 'fill-extrusion',
        source: id,
        paint: {
          'fill-extrusion-color': this.color(),
          'fill-extrusion-height': ['*', ['coalesce', ['get', 'value'], 0], heightScale],
          'fill-extrusion-opacity': opacity,
          'fill-extrusion-height-transition': { duration: 0 },
        },
      });
      this.visible = full;
      this.setMode(mode);
      this.click = (e) => {
        if (this.destroyed || !this.resources.current()) return;
        const hit = map.queryRenderedFeatures(e.point, {
          layers: [this.layerIds[this.mode === '3d' ? 2 : 0]],
        })[0];
        if (hit) {
          if (this.effect === 'column') {
            const row = this.filtered[hit.properties.index];
            if (row) this.onPick(row);
          } else this.onPick(hit);
        }
      };
      this.remove = () => this.destroy();
      map.on('click', this.click);
      map.on('remove', this.remove);
    } catch (error) {
      this.stopIntro?.();
      if (this.click) map.off('click', this.click);
      if (this.remove) map.off('remove', this.remove);
      this.resources.clear();
      throw error;
    }
  }
  domainMaximum(full, data) {
    // A filtered mean can exceed every unfiltered cell mean. Use the sample upper bound.
    const maximum =
      this.options.aggregation === 'mean'
        ? data.features.reduce((n, f) => Math.max(n, f.properties?.[this.options.valueField] ?? 0), 0)
        : full.features.reduce((n, f) => Math.max(n, f.properties.value ?? 0), 0);
    if (!Number.isFinite(maximum * this.heightScale)) throw Error('Derived height overflow');
    return maximum;
  }
  assertValue(full) {
    if (this.effect === 'column' && full.metadata.inputCount && !full.features.length)
      throw Error('No column metric found');
  }
  color() {
    return rampExpression(this.colors, this.maximum, this.theme, this.scale);
  }
  height(progress = 1) {
    const value = ['coalesce', ['get', 'value'], 0];
    const fraction = ['/', value, this.maximum || 1];
    const mapped = this.scale === 'sqrt' ? ['sqrt', fraction] : ['log10', ['+', 1, ['*', 9, fraction]]];
    return this.scale === 'linear'
      ? ['*', value, this.heightScale * progress]
      : ['*', mapped, this.maximum * this.heightScale * progress];
  }
  raise() {
    this.stopIntro?.();
    if (this.mode !== '3d') return;
    this.stopIntro = animateHeight(this.introDuration, (progress) => {
      if (!this.destroyed && this.resources.current())
        this.map.setPaintProperty(this.layerIds[2], 'fill-extrusion-height', this.height(progress));
    });
  }
  rebuild(data, options, predicate, full) {
    if (full) this.assertValue(full);
    const origin = full?.metadata.origin ?? this.origin;
    const maximum = full ? this.domainMaximum(full, data) : this.maximum;
    const filtered = data.features.filter(predicate);
    // Keep the full dataset's color domain even when the visible set is smaller.
    const visible =
      full && filtered.length === data.features.length
        ? full
        : aggregateCells(fc(filtered), { ...options, origin });
    this.map.getSource(this.id).setData(visible);
    Object.assign(this, { data, options, predicate, origin, maximum, visible, filtered });
    if (full) {
      this.stopIntro?.();
      this.setTheme(this.theme);
      this.map.setPaintProperty(this.layerIds[2], 'fill-extrusion-height', this.height());
    }
    return visible.metadata.inputCount;
  }
  setData(data) {
    if (this.destroyed || !this.resources.current()) return;
    const copy = structuredClone(data);
    return this.rebuild(copy, this.options, this.predicate, aggregateCells(copy, this.options));
  }
  setFilter(predicate = () => true) {
    if (this.destroyed || !this.resources.current()) return;
    return this.rebuild(this.data, this.options, filterPredicate(predicate));
  }
  setCellSize(cellSize) {
    if (this.destroyed || !this.resources.current()) return;
    const options = { ...this.options, cellSize };
    const full = aggregateCells(this.data, { ...options, origin: this.origin });
    this.rebuild(this.data, options, this.predicate, full);
  }
  setMode(mode) {
    if (!['flat', '3d'].includes(mode)) throw Error('Choose flat or 3d');
    if (this.destroyed || !this.resources.current()) return;
    this.mode = mode;
    this.raise();
    this.layerIds.forEach((id, i) =>
      this.map.setLayoutProperty(id, 'visibility', (mode === '3d' ? i === 2 : i < 2) ? 'visible' : 'none')
    );
  }
  setTheme(theme) {
    themeName(theme);
    if (this.destroyed || !this.resources.current()) return;
    this.theme = theme;
    this.map.setPaintProperty(this.layerIds[0], 'fill-color', this.color());
    this.map.setPaintProperty(this.layerIds[2], 'fill-extrusion-color', this.color());
    this.map.setPaintProperty(this.layerIds[1], 'line-color', theme === 'light' ? '#ffffff' : '#142a40');
  }
  inspect() {
    return {
      id: this.id,
      effect: this.effect,
      scale: this.scale,
      provider: this.provider,
      missingCount: this.visible.metadata.missingCount,
      radiusMeters: this.options.radiusMeters,
      rendererOwner: 'provider-native',
      types: ['fill', 'line', 'fill-extrusion'],
      count: this.visible.metadata.inputCount,
      paused: null,
      destroyed: this.destroyed,
      mode: this.mode,
      cellSize: this.options.cellSize,
      aggregation: this.options.aggregation,
      heightScale: this.heightScale,
      maximum: this.maximum,
      cells: this.visible.features.length,
      inputCount: this.visible.metadata.inputCount,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopIntro?.();
    this.map.off('click', this.click);
    this.map.off('remove', this.remove);
    this.resources.clear();
  }
}
