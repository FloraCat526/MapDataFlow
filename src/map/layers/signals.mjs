/** Flight uses deck.gl. Point pulses and scan sectors use provider style layers. */
import {
  fc,
  coordinate,
  rgb,
  filterPredicate,
  themeName,
  pointFeatures,
  EffectClock,
  check,
  EffectResources,
} from './effect-core.mjs';
export const EFFECT_VERSIONS = Object.freeze({ maplibre: '5.24.0', mapbox: '3.28.1', deck: '9.1.14' });
// Geodesic ground path, unwrapped across the antimeridian; height is illustrative, in metres.
export function buildFlightPath(from, to, { segments = 96, heightRatio = 0.12 } = {}) {
  coordinate(from);
  coordinate(to);
  if (
    !Number.isInteger(segments) ||
    segments < 8 ||
    segments > 512 ||
    !Number.isFinite(heightRatio) ||
    heightRatio < 0 ||
    heightRatio > 1
  )
    throw Error('Invalid arc settings');
  const rad = Math.PI / 180,
    vec = (p) => [
      Math.cos(p[1] * rad) * Math.cos(p[0] * rad),
      Math.cos(p[1] * rad) * Math.sin(p[0] * rad),
      Math.sin(p[1] * rad),
    ];
  const a = vec(from),
    b = vec(to),
    omega = Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          a.reduce((n, v, i) => n + v * b[i], 0)
        )
      )
    );
  if (Math.PI - omega < 1e-5) throw Error('Antipodal route needs an explicit waypoint');
  let previous = from[0];
  const height = Math.min(1600000, omega * 6371000 * heightRatio);
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments,
      s = omega < 1e-8 ? 1 - t : Math.sin((1 - t) * omega) / Math.sin(omega),
      u = omega < 1e-8 ? t : Math.sin(t * omega) / Math.sin(omega),
      v = a.map((x, j) => x * s + b[j] * u);
    let lng = Math.atan2(v[1], v[0]) / rad;
    while (lng - previous > 180) lng -= 360;
    while (lng - previous < -180) lng += 360;
    previous = lng;
    const lat = Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad;
    if (Math.abs(lat) > 85) throw Error('Polar route requires a globe-aware renderer');
    return [lng, lat, i === 0 || i === segments ? 0 : Math.sin(Math.PI * t) * height];
  });
}
export function normalizeFlights(rows, options = {}) {
  if (!Array.isArray(rows)) throw Error('Flights must be an array');
  const ids = new Set();
  return rows.map((r, i) => {
    if (r.id == null || ids.has(String(r.id))) throw Error('Routes require unique IDs');
    ids.add(String(r.id));
    const color = rgb(r.color ?? options.color ?? '#38bdf8');
    return {
      ...r,
      id: String(r.id),
      color,
      path: buildFlightPath(r.source, r.target, options),
      offset: (i * 0.61803398875) % 1,
    };
  });
}
// Find a seam outside the routes, including routes travelling in opposite directions
// across the date line. Align only the display paths, preserving the original OD rows.
function alignFlightPaths(rows) {
  if (!rows.length) return;
  const intervals = [];
  for (const { path } of rows) {
    // Longitudes along each non-polar great circle are already unwrapped and monotonic.
    const start = path[0][0],
      end = path.at(-1)[0];
    const west = ((Math.min(start, end) % 360) + 360) % 360;
    const east = west + Math.abs(end - start);
    intervals.push([west, Math.min(360, east)]);
    if (east > 360) intervals.push([0, east - 360]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  let limit = 0,
    gap = 0,
    seam = intervals[0][0];
  for (let i = 0; i < intervals.length; i++) {
    limit = Math.max(limit, intervals[i][1]);
    const next = intervals[i + 1]?.[0] ?? intervals[0][0] + 360;
    if (next - limit > gap) {
      gap = next - limit;
      seam = next % 360;
    }
  }
  if (seam >= 180) seam -= 360;
  for (const row of rows) {
    const first = row.path[0],
      last = row.path.at(-1);
    const shift = 360 * Math.ceil((seam - Math.min(first[0], last[0]) - 1e-9) / 360);
    if (shift) for (const p of row.path) p[0] += shift;
    row.source = first.slice(0, 2);
    row.target = last.slice(0, 2);
  }
}

function flightBounds(rows) {
  if (!rows.length) return null;
  let west = Infinity,
    south = Infinity,
    east = -Infinity,
    north = -Infinity;
  for (const row of rows)
    for (const [lng, lat] of row.path) {
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  return [
    [west, south],
    [east, north],
  ];
}

export class FlightLayer {
  constructor(
    map,
    {
      provider = 'maplibre',
      id = 'geo-flights',
      deck,
      data = [],
      duration = 6500,
      trailLength = 0.2,
      heightRatio = 0.12,
      lineWidth = 1.5,
      minLineWidth,
      widthField,
      color,
      theme = 'dark',
      onPick = () => {},
    } = {}
  ) {
    check(map, provider, id);
    this.provider = provider;
    if (
      ['MapboxOverlay', 'PathLayer', 'TripsLayer', 'ScatterplotLayer'].some(
        (name) => typeof deck?.[name] !== 'function'
      )
    )
      throw Error(
        'Load pinned deck.gl with MapboxOverlay, PathLayer, TripsLayer and ScatterplotLayer before FlightLayer'
      );
    if (
      !Number.isFinite(duration) ||
      duration < 1000 ||
      !Number.isFinite(trailLength) ||
      trailLength <= 0 ||
      trailLength > 1
    )
      throw Error('Invalid timing');
    this.map = map;
    this.id = id;
    this.deck = deck;
    this.duration = duration;
    this.trailLength = trailLength;
    this.heightRatio = heightRatio;
    this.appearance = {
      lineWidth,
      minLineWidth: minLineWidth ?? Math.min(0.7, lineWidth),
      widthField,
      color,
    };
    this.theme = themeName(theme);
    this.onPick = onPick;
    this.predicate = () => true;
    this.destroyed = false;
    this.hover = null;
    this.overlay = new deck.MapboxOverlay({ interleaved: false, layers: [] });
    try {
      map.addControl(this.overlay);
      this.overlayAdded = true;
      this.clock = new EffectClock((t) => this.draw(t));
      this.setData(data);
      this.clock.sync();
      this.remove = () => this.destroy();
      map.on('remove', this.remove);
    } catch (error) {
      this.clock?.destroy();
      if (this.remove) map.off('remove', this.remove);
      if (this.overlayAdded) map.removeControl(this.overlay);
      throw error;
    }
  }
  rebuild(rows, originalById, predicate) {
    const visible = rows.filter((r) => predicate(originalById.get(r.id)));
    const trips = visible.flatMap((r) =>
      [-1, 0, 1].map((c) => ({
        ...r,
        timestamps: r.path.map((_, i) => (i / (r.path.length - 1) + r.offset + c) * this.duration),
      }))
    );
    const origins = [...new Map(visible.map((r) => [r.source.join(','), r.source])).values()];
    const state = {
      rows,
      originalById,
      predicate,
      visible,
      trips,
      origins,
      bounds: flightBounds(visible),
      hover: null,
    };
    this.draw(this.clock.time, state);
    Object.assign(this, state);
    return visible.length;
  }
  setData(data) {
    if (this.destroyed) return;
    const input = structuredClone(data);
    const { lineWidth, minLineWidth, widthField, color } = this.appearance;
    const rows = normalizeFlights(input, { heightRatio: this.heightRatio, color });
    const max = widthField
      ? input.reduce((largest, f) => {
          if (!Number.isFinite(f[widthField]) || f[widthField] < 0)
            throw Error('Flight widths need nonnegative numbers');
          return Math.max(largest, f[widthField]);
        }, 0)
      : 0;
    rows.forEach(
      (row, i) =>
        (row.drawWidth = widthField
          ? minLineWidth + (lineWidth - minLineWidth) * (max ? input[i][widthField] / max : 0)
          : lineWidth)
    );
    alignFlightPaths(rows);
    return this.rebuild(rows, new Map(input.map((r) => [String(r.id), r])), this.predicate);
  }
  setFilter(predicate = () => true) {
    if (this.destroyed) return;
    return this.rebuild(this.rows, this.originalById, filterPredicate(predicate));
  }
  setTheme(theme) {
    this.theme = themeName(theme);
    if (!this.destroyed) this.draw(this.clock.time);
  }
  draw(time, { visible, trips, origins, hover } = this) {
    if (this.destroyed) return;
    const { PathLayer, TripsLayer, ScatterplotLayer } = this.deck,
      t = time % this.duration,
      dim = (r) => (hover && r.id !== hover?.id ? 0.12 : 1);
    const colors = (r, alpha) => [
        ...r.color.map((v) => (this.theme === 'light' ? Math.round(v * 0.6) : v)),
        Math.round(alpha * dim(r)),
      ],
      onHover = (info) => {
        const next = info.object ?? null;
        if (next?.id !== this.hover?.id) {
          this.hover = next;
          this.draw(this.clock.time);
        }
      },
      onClick = (info) => info.object && this.onPick(this.originalById.get(info.object.id));
    const parameters = { depthWriteEnabled: false, depthCompare: 'always' };
    const common = {
      parameters,
      billboard: true,
      data: visible,
      getPath: (r) => r.path,
      widthUnits: 'pixels',
      jointRounded: true,
      capRounded: true,
    };
    this.overlay.setProps({
      layers: [
        new PathLayer({
          ...common,
          id: this.id + '-glow',
          getColor: (r) => colors(r, 25),
          getWidth: (r) => r.drawWidth + 3.5,
          pickable: false,
          updateTriggers: { getColor: [hover?.id, this.theme] },
        }),
        new PathLayer({
          ...common,
          id: this.id + '-paths',
          getColor: (r) => colors(r, this.theme === 'light' ? 110 : 85),
          getWidth: (r) => r.drawWidth * 0.73,
          pickable: true,
          onHover,
          onClick,
          updateTriggers: { getColor: [hover?.id, this.theme] },
        }),
        new TripsLayer({
          parameters,
          billboard: true,
          id: this.id + '-trails',
          data: trips,
          getPath: (r) => r.path,
          getTimestamps: (r) => r.timestamps,
          getColor: (r) => colors(r, 255),
          getWidth: (r) => r.drawWidth,
          widthUnits: 'pixels',
          currentTime: t,
          trailLength: this.duration * this.trailLength,
          fadeTrail: true,
          capRounded: true,
          jointRounded: true,
          pickable: false,
          updateTriggers: { getColor: [hover?.id, this.theme] },
        }),
        new ScatterplotLayer({
          parameters,
          id: this.id + '-ends',
          data: visible,
          getPosition: (r) => r.target,
          getFillColor: (r) => colors(r, hover?.id === r.id ? 230 : 130),
          radiusUnits: 'pixels',
          getRadius: (r) => (hover?.id === r.id ? 4 : 3.2),
          stroked: false,
          pickable: true,
          onHover,
          onClick,
          updateTriggers: { getFillColor: [hover?.id, this.theme], getRadius: [hover?.id] },
        }),
        new ScatterplotLayer({
          parameters,
          id: this.id + '-origins',
          data: origins,
          getPosition: (r) => r,
          getFillColor: this.theme === 'light' ? [30, 64, 175] : [240, 249, 255],
          radiusUnits: 'pixels',
          getRadius: 5,
          stroked: true,
          getLineColor: [56, 189, 248],
          lineWidthUnits: 'pixels',
          getLineWidth: 2,
        }),
      ],
    });
  }
  pause() {
    this.clock.pause();
  }
  play() {
    if (!this.destroyed) this.clock.play();
  }
  inspect() {
    return {
      id: this.id,
      effect: 'flight',
      duration: this.duration,
      heightRatio: this.heightRatio,
      trailLength: this.trailLength,
      bounds: this.bounds?.map((pair) => [...pair]) ?? null,
      provider: this.provider,
      rendererOwner: 'third-party',
      library: 'deck.gl',
      version: EFFECT_VERSIONS.deck,
      types: ['PathLayer', 'TripsLayer', 'ScatterplotLayer'],
      fallbackReason: 'Elevated 3D arcs and fading trails beyond the bundled native 2D recipe',
      count: this.visible.length,
      paused: this.clock.paused,
      destroyed: this.destroyed,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clock.destroy();
    this.map.off('remove', this.remove);
    this.map.removeControl(this.overlay);
  }
}
export class PulsePointLayer {
  constructor(
    map,
    {
      provider = 'maplibre',
      id = 'geo-pulse',
      data = fc([]),
      color = '#38bdf8',
      radius = 4,
      period = 2400,
      theme = 'dark',
      onPick = () => {},
    } = {}
  ) {
    check(map, provider, id);
    this.provider = provider;
    if (!Number.isFinite(radius) || radius <= 0 || radius > 100)
      throw Error('radius must be a finite pixel value in (0, 100]');
    if (!Array.isArray(color)) rgb(color);
    else if (!color.length) throw Error('Color expression must not be empty');
    this.map = map;
    this.id = id;
    this.color = color;
    this.radius = radius;
    this.period = period;
    this.theme = themeName(theme);
    this.onPick = onPick;
    this.destroyed = false;
    this.predicate = () => true;
    this.input = structuredClone(data);
    this.rows = pointFeatures(this.input, 'PulsePointLayer', (i) => ({
      __pulseOffset: (i * 0.61803398875) % 1,
    }));
    this.layerIds = [id + '-halo', id + '-core'];
    if (map.getSource(id) || this.layerIds.some((x) => map.getLayer(x)))
      throw Error('Effect ID already exists');
    this.resources = new EffectResources(map);
    try {
      this.resources.addSource(id, { type: 'geojson', data: fc([]) });
      this.resources.addLayer({
        id: this.layerIds[0],
        type: 'circle',
        source: id,
        paint: {
          'circle-color': color,
          'circle-radius': 16,
          'circle-opacity': 0.12,
          'circle-stroke-color': color,
          'circle-stroke-width': 1,
          'circle-stroke-opacity': 0.35,
        },
      });
      this.resources.addLayer({
        id: this.layerIds[1],
        type: 'circle',
        source: id,
        paint: {
          'circle-color': color,
          'circle-radius': radius,
          'circle-stroke-width': 1,
          'circle-stroke-color': theme === 'light' ? '#fff' : '#132133',
        },
      });
      this.click = (e) => {
        if (this.destroyed || !this.resources.current()) return;
        const hit = map.queryRenderedFeatures(e.point, { layers: [this.layerIds[1]] })[0];
        if (hit) this.onPick(this.input.features[Number(hit.properties.__effectIndex)]);
      };
      map.on('click', this.click);
      this.clock = new EffectClock((t) => this.draw(t));
      this.rebuild();
      this.clock.sync();
      this.remove = () => this.destroy();
      map.on('remove', this.remove);
    } catch (error) {
      this.clock?.destroy();
      if (this.click) map.off('click', this.click);
      if (this.remove) map.off('remove', this.remove);
      this.resources.clear();
      throw error;
    }
  }
  rebuild(input = this.input, rows = this.rows, predicate = this.predicate) {
    const visible = rows.filter((f) => predicate(input.features[f.properties.__effectIndex]));
    this.map.getSource(this.id).setData(fc(visible));
    Object.assign(this, { input, rows, predicate, visible });
    this.draw(this.clock.time);
    return visible.length;
  }
  setData(data) {
    if (this.destroyed || !this.resources.current()) return;
    const input = structuredClone(data);
    return this.rebuild(
      input,
      pointFeatures(input, 'PulsePointLayer', (i) => ({ __pulseOffset: (i * 0.61803398875) % 1 }))
    );
  }
  setFilter(predicate = () => true) {
    if (this.destroyed || !this.resources.current()) return;
    return this.rebuild(this.input, this.rows, filterPredicate(predicate));
  }
  draw(time) {
    if (this.destroyed || !this.resources.current()) return;
    const t = ['%', ['+', ['get', '__pulseOffset'], time / this.period], 1],
      id = this.layerIds[0];
    this.map.setPaintProperty(id, 'circle-radius', ['+', this.radius, ['*', t, 20]]);
    this.map.setPaintProperty(id, 'circle-opacity', ['*', ['-', 1, t], 0.2]);
    this.map.setPaintProperty(id, 'circle-stroke-opacity', ['*', ['-', 1, t], 0.5]);
  }
  setTheme(theme) {
    this.theme = themeName(theme);
    if (!this.destroyed && this.resources.current())
      this.map.setPaintProperty(
        this.layerIds[1],
        'circle-stroke-color',
        theme === 'light' ? '#fff' : '#132133'
      );
  }
  pause() {
    this.clock.pause();
  }
  play() {
    if (!this.destroyed) this.clock.play();
  }
  inspect() {
    return {
      id: this.id,
      effect: 'pulse',
      radius: this.radius,
      period: this.period,
      provider: this.provider,
      rendererOwner: 'provider-native',
      types: ['circle'],
      count: this.visible.length,
      paused: this.clock.paused,
      destroyed: this.destroyed,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clock.destroy();
    this.map.off('remove', this.remove);
    this.map.off('click', this.click);
    this.resources.clear();
  }
}

// Visual scan around known Point locations. The radius is a display parameter,
// not a measured radar coverage area unless the caller has evidence for it.
const RAD = Math.PI / 180,
  EARTH_RADIUS = 6371008.8;
function radarDestination(origin, bearing, distance) {
  const latitude = origin[1] * RAD,
    longitude = origin[0] * RAD,
    delta = distance / EARTH_RADIUS;
  const nextLatitude = Math.asin(
    Math.sin(latitude) * Math.cos(delta) + Math.cos(latitude) * Math.sin(delta) * Math.cos(bearing)
  );
  let nextLongitude =
    (longitude +
      Math.atan2(
        Math.sin(bearing) * Math.sin(delta) * Math.cos(latitude),
        Math.cos(delta) - Math.sin(latitude) * Math.sin(nextLatitude)
      )) /
    RAD;
  while (nextLongitude - origin[0] > 180) nextLongitude -= 360;
  while (nextLongitude - origin[0] < -180) nextLongitude += 360;
  const next = [nextLongitude, nextLatitude / RAD];
  if (Math.abs(next[0]) > 180 || Math.abs(next[1]) > 85)
    throw Error('Radar range crosses supported map bounds');
  return next;
}
function radarRing(origin, radius, kind) {
  const coordinates = Array.from({ length: 65 }, (_, i) =>
    radarDestination(origin, (i * Math.PI) / 32, radius)
  );
  return { type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates } };
}
function radarSector(origin, radius, start, end, opacity) {
  const coordinates = [
    origin,
    ...Array.from({ length: 5 }, (_, i) => radarDestination(origin, start + ((end - start) * i) / 4, radius)),
    origin,
  ];
  return {
    type: 'Feature',
    properties: { opacity },
    geometry: { type: 'Polygon', coordinates: [coordinates] },
  };
}
export class RadarScanLayer {
  constructor(
    map,
    {
      provider = 'maplibre',
      id = 'geo-radar',
      data = fc([]),
      radiusMeters = 18000,
      period = 6000,
      sweepAngle = 100,
      opacity = 0.58,
      color = '#38bdf8',
      theme = 'dark',
      onPick = () => {},
    } = {}
  ) {
    check(map, provider, id);
    this.provider = provider;
    rgb(color);
    themeName(theme);
    if (!Number.isFinite(radiusMeters) || radiusMeters < 100 || radiusMeters > 100000)
      throw Error('radiusMeters must be 100–100000 metres');
    if (!Number.isFinite(period) || period < 2000 || period > 30000)
      throw Error('period must be 2000–30000 milliseconds');
    if (!Number.isFinite(sweepAngle) || sweepAngle < 10 || sweepAngle > 180)
      throw Error('sweepAngle must be 10–180 degrees');
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw Error('opacity must be 0–1');
    this.map = map;
    this.id = id;
    this.radiusMeters = radiusMeters;
    this.period = period;
    this.sweepAngle = sweepAngle;
    this.opacity = opacity;
    this.color = color;
    this.theme = theme;
    this.onPick = onPick;
    this.predicate = () => true;
    this.destroyed = false;
    this.input = structuredClone(data);
    this.rows = pointFeatures(this.input, 'RadarScanLayer');
    this.sources = [id + '-scan', id + '-static'];
    this.layerIds = [
      id + '-sector',
      id + '-rings',
      id + '-beam-glow',
      id + '-beam',
      id + '-halo',
      id + '-core',
    ];
    if (this.sources.some((x) => map.getSource(x)) || this.layerIds.some((x) => map.getLayer(x)))
      throw Error('Effect ID already exists');
    this.visible = this.rows;
    this.staticData = this.staticFeatures(this.visible);
    this.resources = new EffectResources(map);
    try {
      this.resources.addSource(this.sources[0], { type: 'geojson', data: fc([]) });
      this.resources.addSource(this.sources[1], { type: 'geojson', data: this.staticData });
      // Contiguous translucent wedges form a broad fading face. Disable polygon
      // edge antialiasing so internal wedge boundaries do not become a spoke grid.
      this.resources.addLayer({
        id: this.layerIds[0],
        type: 'fill',
        source: this.sources[0],
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': color, 'fill-opacity': ['get', 'opacity'], 'fill-antialias': false },
      });
      this.resources.addLayer({
        id: this.layerIds[1],
        type: 'line',
        source: this.sources[1],
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: {
          'line-color': color,
          'line-width': ['case', ['==', ['get', 'kind'], 'outer'], 1.1, 0.6],
          'line-opacity': this.ringOpacity(),
        },
      });
      this.resources.addLayer({
        id: this.layerIds[2],
        type: 'line',
        source: this.sources[0],
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: {
          'line-color': color,
          'line-width': 4,
          'line-blur': 3,
          'line-opacity': theme === 'light' ? 0.12 : 0.28,
        },
      });
      this.resources.addLayer({
        id: this.layerIds[3],
        type: 'line',
        source: this.sources[0],
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': color, 'line-width': 1.1, 'line-opacity': 0.9 },
      });
      this.resources.addLayer({
        id: this.layerIds[4],
        type: 'circle',
        source: this.sources[1],
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 7,
          'circle-color': color,
          'circle-opacity': theme === 'light' ? 0.1 : 0.16,
        },
      });
      this.resources.addLayer({
        id: this.layerIds[5],
        type: 'circle',
        source: this.sources[1],
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 3.5,
          'circle-color': color,
          'circle-stroke-width': 0.8,
          'circle-stroke-color': theme === 'light' ? '#fff' : '#e0f2fe',
        },
      });
      this.click = (e) => {
        if (this.destroyed || !this.resources.current()) return;
        const hit = map.queryRenderedFeatures(e.point, { layers: [this.layerIds[5]] })[0];
        if (hit) this.onPick(this.input.features[Number(hit.properties.__effectIndex)]);
      };
      this.clock = new EffectClock((t) => this.draw(t));
      this.draw(0, true);
      this.clock.sync();
      this.remove = () => this.destroy();
      this.viewport = () => this.draw(this.clock.time, true);
      map.on('click', this.click);
      map.on('remove', this.remove);
      map.on('moveend', this.viewport);
    } catch (error) {
      this.destroy();
      throw error;
    }
  }
  staticFeatures(rows) {
    return fc(
      rows.flatMap((f) => {
        const center = f.geometry.coordinates;
        return [
          radarRing(center, this.radiusMeters, 'outer'),
          radarRing(center, this.radiusMeters * 0.5, 'inner'),
          f,
        ];
      })
    );
  }
  ringOpacity() {
    return [
      'case',
      ['==', ['get', 'kind'], 'outer'],
      this.theme === 'light' ? 0.36 : 0.6,
      this.theme === 'light' ? 0.12 : 0.16,
    ];
  }
  scanFeatures(time, visible = this.visible) {
    const features = [],
      segments = 40,
      width = this.sweepAngle * RAD,
      step = width / segments,
      alpha = this.opacity * (this.theme === 'light' ? 0.7 : 1),
      bounds = this.map.getBounds?.();
    for (const f of visible) {
      const center = f.geometry.coordinates,
        index = f.properties.__effectIndex,
        angle = 2 * Math.PI * ((time / this.period + index * 0.61803398875) % 1);
      // Cull only animation geometry, never input records or static pick anchors.
      // A conservative geographic box also retains partially visible scan faces.
      if (bounds) {
        const latRadius = this.radiusMeters / EARTH_RADIUS / RAD,
          lngRadius = latRadius / Math.cos((Math.abs(center[1]) + latRadius) * RAD);
        const west = bounds.getWest(),
          east = bounds.getEast(),
          lng = center[0] + 360 * Math.round(((west + east) / 2 - center[0]) / 360);
        if (
          center[1] + latRadius < bounds.getSouth() ||
          center[1] - latRadius > bounds.getNorth() ||
          lng + lngRadius < west ||
          lng - lngRadius > east
        )
          continue;
      }
      for (let segment = 0; segment < segments; segment++) {
        const start = angle - width + segment * step;
        features.push(
          radarSector(
            center,
            this.radiusMeters,
            start,
            start + step,
            alpha * Math.pow((segment + 0.5) / segments, 1.35)
          )
        );
      }
      features.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [center, radarDestination(center, angle, this.radiusMeters)],
        },
      });
    }
    return fc(features);
  }
  draw(time, force = false) {
    if (this.destroyed || !this.resources.current()) return;
    if (!force && this.lastDraw !== undefined && time - this.lastDraw < 33) return;
    this.lastDraw = time;
    this.map.getSource(this.sources[0]).setData(this.scanFeatures(time));
  }
  rebuild(input, rows, predicate) {
    const visible = rows.filter((f) => predicate(input.features[f.properties.__effectIndex]));
    const staticData = this.staticFeatures(visible);
    const scanData = this.scanFeatures(this.clock.time, visible);
    const anchors = this.map.getSource(this.sources[1]);
    anchors.setData(staticData);
    try {
      this.map.getSource(this.sources[0]).setData(scanData);
    } catch (error) {
      anchors.setData(this.staticData);
      throw error;
    }
    Object.assign(this, { input, rows, predicate, visible, staticData, lastDraw: this.clock.time });
    return visible.length;
  }
  setData(data) {
    if (this.destroyed || !this.resources.current()) return;
    const input = structuredClone(data);
    return this.rebuild(input, pointFeatures(input, 'RadarScanLayer'), this.predicate);
  }
  setFilter(predicate = () => true) {
    if (this.destroyed || !this.resources.current()) return;
    return this.rebuild(this.input, this.rows, filterPredicate(predicate));
  }
  setTheme(theme) {
    themeName(theme);
    if (this.destroyed || !this.resources.current()) return;
    this.theme = theme;
    this.map.setPaintProperty(this.layerIds[1], 'line-opacity', this.ringOpacity());
    this.map.setPaintProperty(this.layerIds[2], 'line-opacity', theme === 'light' ? 0.12 : 0.28);
    this.map.setPaintProperty(this.layerIds[4], 'circle-opacity', theme === 'light' ? 0.1 : 0.16);
    this.map.setPaintProperty(
      this.layerIds[5],
      'circle-stroke-color',
      theme === 'light' ? '#fff' : '#e0f2fe'
    );
    this.draw(this.clock.time, true);
  }
  pause() {
    this.clock.pause();
  }
  play() {
    if (!this.destroyed) this.clock.play();
  }
  inspect() {
    return {
      id: this.id,
      effect: 'radar',
      provider: this.provider,
      rendererOwner: 'provider-native',
      types: ['fill', 'line', 'circle'],
      count: this.visible.length,
      paused: this.clock.paused,
      destroyed: this.destroyed,
      radiusMeters: this.radiusMeters,
      period: this.period,
      sweepAngle: this.sweepAngle,
      opacity: this.opacity,
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clock?.destroy();
    if (this.remove) this.map.off('remove', this.remove);
    if (this.click) this.map.off('click', this.click);
    if (this.viewport) this.map.off('moveend', this.viewport);
    this.resources.clear();
  }
}
