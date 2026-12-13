import { requireWgs84 } from '../../shared/crs.mjs';
import { validateMapOptions } from '../options.mjs';
import { colorMapping } from '../color-scale.mjs';
export const HEAT_STOPS = Object.freeze(
  [
    [0, 'rgba(36,70,150,0)'],
    [0.12, 'rgba(46,110,220,0.25)'],
    [0.32, 'rgba(28,180,220,0.65)'],
    [0.55, 'rgba(60,215,168,0.85)'],
    [0.7, 'rgba(245,219,96,0.95)'],
    [0.84, 'rgba(250,145,66,0.98)'],
    [0.94, 'rgba(225,70,65,1)'],
    [1, 'rgba(225,70,65,1)'],
  ].map((stop) => Object.freeze(stop))
);
// Estimate overlap on a Mercator grid once from the full dataset. The resulting
// zoom curve stays fixed while filtering; this is relative density, not a count legend.
function heatRadiusAt(radius, zoom) {
  if (!Array.isArray(radius)) return radius;
  const i = radius.findIndex((pair) => pair[0] >= zoom);
  if (i < 0) return radius.at(-1)[1];
  if (!i) return radius[0][1];
  const [z1, r1] = radius[i - 1],
    [z2, r2] = radius[i];
  return r1 + ((r2 - r1) * (zoom - z1)) / (z2 - z1);
}
export function calibratedHeatIntensity(features, weight, radii) {
  const stops = [];
  for (const zoom of [0, 4, 8, 10, 12, 14, 16, 20, 24]) {
    const radius = heatRadiusAt(radii, zoom);
    const world = 512 * 2 ** zoom,
      cells = Math.ceil(world / radius),
      grid = new Map();
    for (const f of features) {
      const mass = weight === 'count' ? 1 : f.properties.value;
      if (!(mass > 0)) continue;
      const [lng, lat] = f.geometry.coordinates,
        sin = Math.sin((Math.max(-85.051129, Math.min(85.051129, lat)) * Math.PI) / 180);
      const x = Math.floor((((((lng + 180) / 360) % 1) + 1) % 1) * cells);
      const y = Math.floor(((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world) / radius);
      const key = x + ',' + y;
      grid.set(key, (grid.get(key) || 0) + mass);
    }
    const densities = [];
    for (const [key, mass] of grid) {
      const [x, y] = key.split(',').map(Number);
      let sum = mass;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          sum +=
            (grid.get(((x + dx + cells) % cells) + ',' + (y + dy)) || 0) * Math.exp(-2 * (dx * dx + dy * dy));
        }
      densities.push(sum);
    }
    densities.sort((a, b) => a - b);
    const overlap = densities[Math.floor((densities.length - 1) * 0.95)] || 1;
    stops.push(zoom, 2.2 / overlap);
  }
  return ['interpolate', ['linear'], ['zoom'], ...stops];
}
export function clusterCameraOptions(center, zoom) {
  return {
    center,
    zoom,
    ...(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? { duration: 0 } : {}),
  };
}
// Shared GeoJSON/style recipes. Rendering is performed by the selected SDK.
export function pointStyle(spec) {
  const keys = ['pointRadius', 'opacity', 'glow', 'glowRadius', 'glowIntensity', 'blendMode'];
  if (spec.effect !== 'points') {
    if (keys.some((key) => Object.hasOwn(spec, key)))
      throw Error('Point appearance options require a scatter-point effect');
    return null;
  }
  const settings = {
    pointRadius: 5,
    opacity: 1,
    glow: false,
    glowRadius: 6,
    glowIntensity: 0.18,
    blendMode: 'normal',
    ...Object.fromEntries(keys.filter((key) => Object.hasOwn(spec, key)).map((key) => [key, spec[key]])),
  };
  for (const key of ['pointRadius', 'glowRadius'])
    if (!Number.isFinite(settings[key]) || settings[key] <= 0 || settings[key] > 100)
      throw Error(`${key} must be a finite pixel value in (0, 100]`);
  for (const key of ['opacity', 'glowIntensity'])
    if (!Number.isFinite(settings[key]) || settings[key] < 0 || settings[key] > 1)
      throw Error(`${key} must be a finite number in [0, 1]`);
  if (typeof settings.glow !== 'boolean') throw Error('glow must be boolean');
  if (!['normal', 'additive'].includes(settings.blendMode))
    throw Error('blendMode must be normal or additive');
  return settings;
}

export function prepareGlLayer(data, spec, prefix = 'geo-viz') {
  const appearance = pointStyle(spec);
  const maxRadius = spec.maxRadius ?? 28,
    heatRadius = spec.heatRadius ?? 22,
    lineWidth = spec.lineWidth ?? 3;
  for (const n of [maxRadius, heatRadius, lineWidth])
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 100)
      throw Error('Visual sizes must be finite in (0, 100]');
  const light = spec.theme === 'light',
    stroke = light ? '#0f172a' : '#e0f2fe',
    missing = spec.missingColor || (light ? '#64748b' : '#94a3b8');
  const supported = {
    points: ['Point'],
    bubble: ['Point'],
    cluster: ['Point'],
    heatmap: ['Point'],
    line: ['LineString', 'MultiLineString'],
    fill: ['Polygon', 'MultiPolygon'],
    extrusion: ['Polygon', 'MultiPolygon'],
  };
  if (!Object.hasOwn(supported, spec.effect)) throw Error('Unknown recipe effect');
  validateMapOptions(spec.effect, spec);
  const sizeMetric = spec.sizeBy === 'value' || spec.widthBy === 'value';
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length)
    throw Error('No features to render');
  requireWgs84(data);
  if (
    spec.outlineMode !== undefined &&
    (spec.effect !== 'fill' || !['fixed', 'adaptive'].includes(spec.outlineMode))
  ) {
    throw new Error('outlineMode requires fill and must be fixed or adaptive');
  }
  const lookup = new Map();
  const features = data.features.map((f) => {
    if (!supported[spec.effect].includes(f.geometry?.type))
      throw Error('Geometry does not match recipe; explicitly transform or select a layer first');
    if (typeof f.id !== 'string' || lookup.has(f.id)) throw Error('Unique stable string IDs required');
    lookup.set(f.id, f);
    const v = f.properties?.__viz?.value;
    return {
      type: 'Feature',
      id: f.id,
      geometry: structuredClone(f.geometry),
      properties: {
        viz_id: f.id,
        ...(spec.labelBy === 'label' ? { label: String(f.properties?.__viz?.label ?? '') } : {}),
        category: f.properties?.__viz?.category ?? null,
        value: typeof v === 'number' && Number.isFinite(v) ? v : null,
      },
    };
  });
  const values = features.map((f) => f.properties.value).filter((v) => v !== null);
  const colorBy =
    spec.colorBy || (['bubble', 'fill', 'extrusion'].includes(spec.effect) ? 'value' : 'constant');
  const metric =
    ['bubble', 'extrusion'].includes(spec.effect) ||
    colorBy === 'value' ||
    sizeMetric ||
    spec.labelBy === 'value' ||
    (spec.effect === 'heatmap' && spec.weight === 'value');
  if (sizeMetric && values.some((v) => v < 0)) throw Error('Size encoding requires nonnegative values');
  if (metric && !values.length) throw Error('No finite metric on rendered features');
  if (spec.effect === 'heatmap' && !['count', 'value'].includes(spec.weight))
    throw Error('Heatmap requires explicit count or value weight');
  if (spec.effect === 'bubble' && values.some((v) => v < 0) && spec.sizeMode !== 'absolute')
    throw Error('Signed bubbles require absolute size and sign color');
  if (
    (spec.effect === 'extrusion' || (spec.effect === 'heatmap' && spec.weight === 'value')) &&
    values.some((v) => v < 0)
  )
    throw Error('Negative height/heat contribution is not supported');
  if (
    spec.effect === 'extrusion' &&
    (!(spec.heightScale > 0) || !Number.isFinite(spec.heightScale) || !spec.unit)
  )
    throw Error('Extrusion needs a positive heightScale (metres per metric unit) and unit');
  let lo = values.length ? values.reduce((a, b) => Math.min(a, b)) : 0;
  let hi = values.length ? values.reduce((a, b) => Math.max(a, b)) : 0;
  const maxAbs = Math.max(Math.abs(lo), Math.abs(hi));
  const mapping = colorMapping(features, spec);
  if (spec.effect === 'bubble' && values.some((v) => v < 0) && colorBy !== 'value')
    throw Error('Signed bubbles require value color encoding');
  // Fixed full-data domain; filters and style changes do not renormalize it.
  for (const f of features) {
    const p = f.properties,
      v = p.value;
    p.color = mapping.get(p);
    if (sizeMetric) {
      const upper = spec.widthMaxValue ?? hi;
      const scale = upper > 0 && v !== null ? Math.min(1, v / upper) : 0;
      if (spec.sizeBy === 'value')
        p.pointSize =
          (spec.minRadius ?? 0) + (appearance.pointRadius - (spec.minRadius ?? 0)) * Math.sqrt(scale);
      if (spec.widthBy === 'value')
        p.width =
          v === null
            ? (spec.missingLineWidth ?? spec.minLineWidth ?? 0)
            : (spec.minLineWidth ?? 0) + (lineWidth - (spec.minLineWidth ?? 0)) * scale;
    }
    p.radius = v === null || v === 0 ? 0 : maxRadius * Math.sqrt(Math.abs(v) / maxAbs);
    p.height = v === null ? 0 : v * (spec.heightScale || 1);
    if (!Number.isFinite(p.height)) throw Error('Derived height must be finite');
  }
  const source = { type: 'geojson', data: { type: 'FeatureCollection', features }, promoteId: 'viz_id' };
  if (spec.effect === 'cluster')
    Object.assign(source, {
      cluster: true,
      clusterRadius: spec.clusterRadius ?? 50,
      clusterMaxZoom: spec.clusterMaxZoom ?? 14,
      maxzoom: Math.max(18, (spec.clusterMaxZoom ?? 14) + 1),
    });
  if (spec.gradient) source.lineMetrics = true;
  const heatIntensity =
    spec.heatIntensity ??
    (spec.effect === 'heatmap'
      ? calibratedHeatIntensity(features, spec.weight, spec.heatRadiusStops ?? heatRadius)
      : 0.8);
  if (
    spec.heatIntensity !== undefined &&
    (typeof heatIntensity !== 'number' ||
      !Number.isFinite(heatIntensity) ||
      heatIntensity <= 0 ||
      heatIntensity > 10)
  )
    throw Error('heatIntensity must be in (0, 10]');
  const stops = spec.colors
    ? [[0, 'rgba(0,0,0,0)'], ...spec.colors.map((color, i) => [(i + 1) / spec.colors.length, color])]
    : HEAT_STOPS;
  const layers = [];
  const layer = (suffix, type, paint, filter, layout) => {
    const l = { id: `${prefix}-${suffix}`, type, source: prefix, paint };
    if (filter) l.filter = filter;
    if (layout) l.layout = layout;
    layers.push(l);
  };
  const valid = ['!=', ['get', 'value'], null],
    absent = ['==', ['get', 'value'], null];
  const additive = appearance?.blendMode === 'additive';
  const radiusValue = spec.sizeBy === 'value' ? ['get', 'pointSize'] : (appearance?.pointRadius ?? 5);
  const dot = {
    'circle-radius': radiusValue,
    'circle-color': ['get', 'color'],
    'circle-stroke-width': spec.strokeWidth ?? (appearance?.glow || additive ? 0 : 1),
    'circle-stroke-color': spec.strokeColor ?? stroke,
  };
  if (appearance) dot['circle-opacity'] = additive ? 0 : appearance.opacity;
  if (spec.effect === 'points') {
    if (appearance.glow && !additive)
      layer('point-glow', 'circle', {
        'circle-radius': sizeMetric
          ? ['+', radiusValue, appearance.glowRadius]
          : appearance.pointRadius + appearance.glowRadius,
        'circle-color': ['get', 'color'],
        'circle-opacity': appearance.opacity * appearance.glowIntensity,
        'circle-blur': 1,
      });
    // Additive rendering is owned by the public component's deck.gl supplement;
    // the transparent native circles retain source-backed picking and selection.
    if (!spec.pointShape || spec.pointShape === 'circle') layer('points', 'circle', dot);
    else
      layer(
        'points',
        'symbol',
        {
          'icon-color': ['get', 'color'],
          'icon-opacity': appearance.opacity,
          'icon-halo-color': spec.strokeColor ?? stroke,
          'icon-halo-width': spec.strokeWidth ?? (appearance.glow ? 0 : 1),
        },
        undefined,
        {
          'icon-image': prefix + '-shape',
          'icon-size': ['/', radiusValue, 24],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        }
      );
  }
  if (spec.effect === 'bubble') {
    const positive = ['all', valid, ['!=', ['get', 'value'], 0]];
    layer(
      'glow',
      'circle',
      {
        'circle-radius': ['*', ['get', 'radius'], 1.35],
        'circle-color': ['get', 'color'],
        'circle-opacity': light ? 0.06 : 0.18,
        'circle-blur': 0.8,
      },
      positive
    );
    layer(
      'bubble',
      'circle',
      {
        'circle-radius': ['get', 'radius'],
        'circle-color': ['get', 'color'],
        'circle-opacity': light ? 0.82 : 0.7,
        'circle-stroke-width': 1,
        'circle-stroke-color': stroke,
      },
      positive,
      { 'circle-sort-key': ['-', ['get', 'radius']] }
    );
    // Tiny proportional circles retain their area; a separate cross marks their position.
    for (const [axis, icon] of [
      ['h', '—'],
      ['v', '│'],
    ])
      layer(
        'tiny-' + axis,
        'symbol',
        { 'text-color': stroke },
        ['all', positive, ['<', ['get', 'radius'], 2]],
        { 'text-field': icon, 'text-size': 10, 'text-allow-overlap': true, 'text-ignore-placement': true }
      );
    layer(
      'zero',
      'circle',
      {
        'circle-radius': 3,
        'circle-color': light ? '#ffffff' : '#0b1220',
        'circle-stroke-color': stroke,
        'circle-stroke-width': 1,
      },
      ['==', ['get', 'value'], 0]
    );
    layer(
      'missing',
      'circle',
      {
        'circle-radius': 4,
        'circle-color': missing,
        'circle-opacity': 0.85,
        'circle-stroke-width': 1,
        'circle-stroke-color': stroke,
      },
      absent
    );
  }
  if (spec.effect === 'cluster') {
    layer(
      'clusters',
      'circle',
      {
        'circle-radius': 20,
        'circle-color': light ? '#6d28d9' : '#818cf8',
        'circle-stroke-color': light ? '#4c1d95' : '#c4b5fd',
        'circle-stroke-width': 2,
      },
      ['has', 'point_count']
    );
    layer('count', 'symbol', { 'text-color': '#fff' }, ['has', 'point_count'], {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-size': 12,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    });
    layer('points', 'circle', dot, ['!', ['has', 'point_count']]);
  }
  if (spec.effect === 'heatmap') {
    layer(
      'heat',
      'heatmap',
      {
        'heatmap-weight': spec.weight === 'count' ? 1 : ['get', 'value'],
        'heatmap-radius': spec.heatRadiusStops
          ? ['interpolate', ['linear'], ['zoom'], ...spec.heatRadiusStops.flat()]
          : heatRadius,
        'heatmap-intensity': heatIntensity,
        'heatmap-opacity': spec.heatOpacity ?? 0.82,
        'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], ...stops.flat()],
      },
      spec.weight === 'value' ? valid : undefined
    );
    // Transparent circles retain exact-location picking without puncturing the density surface.
    layer('points', 'circle', {
      'circle-radius': 3,
      'circle-color': light ? '#0f172a' : '#e2e8f0',
      'circle-opacity': 0,
    });
  }
  if (spec.effect === 'line') {
    const width = spec.widthBy === 'value' ? ['get', 'width'] : lineWidth;
    const ink = spec.gradient
      ? {
          'line-gradient': [
            'interpolate',
            ['linear'],
            ['line-progress'],
            ...spec.gradient.flatMap((color, i) => [i / (spec.gradient.length - 1), color]),
          ],
        }
      : { 'line-color': ['get', 'color'] };
    if (spec.lineGlow !== false)
      layer('glow', 'line', {
        'line-width': sizeMetric ? ['+', width, 7] : lineWidth + 7,
        ...ink,
        'line-opacity': (light ? 0.08 : 0.22) * (spec.lineOpacity ?? 1),
        'line-blur': 4,
      });
    layer('line', 'line', { 'line-width': width, 'line-opacity': spec.lineOpacity ?? 1, ...ink }, undefined, {
      'line-cap': 'round',
      'line-join': 'round',
    });
  }
  if (spec.effect === 'fill' || spec.effect === 'extrusion') {
    if (spec.effect === 'fill')
      layer('fill', 'fill', { 'fill-color': ['get', 'color'], 'fill-opacity': spec.fillOpacity ?? 0.7 });
    else {
      layer(
        'extrusion',
        'fill-extrusion',
        {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 0.8,
        },
        valid
      );
      layer('missing', 'fill', { 'fill-color': missing, 'fill-opacity': 0.4 }, absent);
    }
    // Ground-level lines render above 3D columns in the layer stack; keep them in 2D only.
    if (spec.effect === 'fill') {
      const adaptive = spec.outlineMode === 'adaptive';
      const outline = spec.outlineColor ?? (light ? '#334155' : '#cbd5e1');
      if (spec.outlineGlow)
        layer('outline-glow', 'line', {
          'line-width': (spec.outlineWidth ?? 1) + 5,
          'line-color': outline,
          'line-blur': 4,
          'line-opacity': 0.6,
        });
      layer('outline', 'line', {
        'line-color': outline,
        'line-width':
          spec.outlineWidth ??
          (adaptive ? ['interpolate', ['linear'], ['zoom'], 9, 0.12, 12, 0.4, 15, 0.8] : 0.7),
        'line-opacity': adaptive ? 0.45 : 1,
      });
    }
  }
  if (spec.effect === 'fill') {
    layer('selected', 'line', { 'line-width': 2.5, 'line-color': stroke }, ['==', ['get', 'selected'], true]);
    if (spec.labelBy)
      layer(
        'labels',
        'symbol',
        { 'text-color': stroke, 'text-halo-color': light ? '#ffffff' : '#0a192c', 'text-halo-width': 1.5 },
        spec.labelBy === 'value' ? valid : undefined,
        { 'text-size': 12, 'text-field': ['to-string', ['get', spec.labelBy]] }
      );
  }
  if (data.features.every((f) => f.geometry.type === 'Point'))
    layer(
      'selected',
      'circle',
      {
        'circle-radius': spec.effect === 'bubble' ? ['max', 9, ['+', ['get', 'radius'], 4]] : 9,
        'circle-opacity': 0,
        'circle-stroke-width': 2,
        'circle-stroke-color': light ? '#0f172a' : '#ffffff',
      },
      ['==', ['get', 'selected'], true]
    );
  const legend = {
    heatStops: stops,
    maxRadius,
    heatRadius,
    lineWidth,
    min: lo,
    max: hi,
    split: (lo + hi) / 2,
    maxAbs,
    missing: features.length - values.length,
    zero: values.filter((v) => v === 0).length,
    colorScale: mapping.legend,
    unit: spec.unit || '',
    sizeMode: spec.sizeMode || 'nonnegative',
    weight: spec.weight,
  };
  return { source, layers, lookup, legend };
}

// A small signed distance field keeps square and diamond markers crisp at fractional scales.
function markerImage(shape) {
  const width = 80,
    data = new Uint8Array(width * width * 4);
  for (let row = 0; row < width; row++)
    for (let col = 0; col < width; col++) {
      const x = Math.abs(col + 0.5 - width / 2),
        y = Math.abs(row + 0.5 - width / 2);
      const edge = shape === 'diamond' ? (24 - x - y) * Math.SQRT1_2 : 24 - Math.max(x, y);
      const i = (row * width + col) * 4;
      data.set([255, 255, 255, Math.round(255 * Math.min(1, Math.max(0, 0.75 + edge / 8)))], i);
    }
  return { width, height: width, data };
}
const recipeNamespaces = new WeakMap();
const recipeOwnerKey = 'mapdataflow:recipe-owner';
let recipeOwnerSequence = 0;

function reserveRecipeNamespace(map, requested, fallback, layerSuffixes) {
  let reserved = recipeNamespaces.get(map);
  if (!reserved) {
    reserved = { sources: new Set(), layers: new Set() };
    recipeNamespaces.set(map, reserved);
  }
  const loaded = map.isStyleLoaded();
  const conflict = (id, layers) => {
    if (reserved.sources.has(id) || (loaded && map.getSource(id))) return `source ${id}`;
    const layer = layers.find((id) => reserved.layers.has(id) || (loaded && map.getLayer(id)));
    return layer ? `layer ${layer}` : null;
  };
  const names = (id) => layerSuffixes.map((suffix) => id + suffix);
  let id = requested ?? fallback;
  let layers = names(id);
  let collision = conflict(id, layers);
  for (let index = 2; requested === undefined && collision; index++) {
    id = `${fallback}-${index}`;
    layers = names(id);
    collision = conflict(id, layers);
  }
  if (collision) throw new Error(`Visualization ID conflict: ${collision} already exists.`);
  reserved.sources.add(id);
  layers.forEach((layer) => reserved.layers.add(layer));
  return {
    id,
    release() {
      reserved.sources.delete(id);
      layers.forEach((layer) => reserved.layers.delete(layer));
    },
  };
}

export function mountGlLayer(
  map,
  data,
  spec,
  {
    prefix: requested,
    defaultPrefix = 'geo-viz',
    onPick = () => {},
    onError = () => {},
    provider = 'maplibre',
    pointSupplement = false,
    extraLayerSuffixes = [],
  } = {}
) {
  if (!['mapbox', 'maplibre'].includes(provider)) throw Error('Unsupported GL provider');
  if (spec.blendMode === 'additive' && !pointSupplement)
    throw Error(
      'Use PointsViz/createViz for additive points; native circle layers alone cannot render additive blending'
    );
  const base = requested ?? defaultPrefix;
  if (requested !== undefined && (typeof requested !== 'string' || !requested))
    throw new Error('Visualization ID must be nonempty text.');
  let recipe = prepareGlLayer(data, spec, base);
  const suffixes = recipe.layers.map((layer) => layer.id.slice(base.length));
  const namespace = reserveRecipeNamespace(map, requested, defaultPrefix, [
    ...suffixes,
    ...extraLayerSuffixes,
  ]);
  const prefix = namespace.id;
  if (prefix !== base) {
    recipe.layers = recipe.layers.map((layer, index) => ({
      ...layer,
      id: prefix + suffixes[index],
      source: prefix,
    }));
  }
  // Mapbox returns a serialized layer from getLayer. Use metadata for ownership
  // so a new style reusing one of our IDs is never mistaken for our layer.
  const owner = ++recipeOwnerSequence;
  let ownedSource;
  const glyph = spec.pointShape && spec.pointShape !== 'circle' ? `${prefix}-shape-${owner}` : null;
  let glyphAdded = false;
  const getOwnedSource = () =>
    ownedSource && map.getSource(prefix) === ownedSource ? ownedSource : undefined;
  const getOwnedLayer = (id) => {
    if (!ownedSource) return undefined;
    const layer = map.getLayer(id);
    return layer?.metadata?.[recipeOwnerKey] === owner ? layer : undefined;
  };
  let disposed = false,
    installing = false,
    current = recipe.source.data,
    revision = 0;
  let selected = new Set(),
    activeFilter = () => true;
  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const raise = spec.effect === 'extrusion';
  const introDuration = spec.introDuration ?? (raise ? 0 : spec.bubbleEntrance ? 2000 : 0);
  const animated = (raise || spec.effect === 'bubble') && introDuration > 0;
  let animationFrame = null,
    entranceFinished = !animated || !!motion?.matches || !globalThis.requestAnimationFrame;
  function entrancePaint(layer, progress, scale = progress) {
    if (raise)
      return layer.type === 'fill-extrusion'
        ? {
            'fill-extrusion-height': ['*', ['get', 'height'], 1 - (1 - progress) ** 3],
            'fill-extrusion-height-transition': { duration: 0 },
          }
        : {};
    if (layer.id.endsWith('-selected')) return {};
    const keys =
      layer.type === 'circle'
        ? ['circle-opacity', 'circle-stroke-opacity']
        : layer.type === 'symbol'
          ? ['text-opacity']
          : [];
    const paint = Object.fromEntries(
      keys.flatMap((key) => [
        [key, (layer.paint[key] ?? 1) * progress],
        [key + '-transition', { duration: 0 }],
      ])
    );
    // The small-value cross is a position aid. Reveal it only after circles
    // reach their data-derived radii, so it cannot dominate the entrance.
    if (layer.id.endsWith('-tiny-h') || layer.id.endsWith('-tiny-v'))
      paint['text-opacity'] = progress === 1 && scale === 1 ? 1 : 0;
    if (layer.type === 'circle') {
      const radius = layer.paint['circle-radius'];
      paint['circle-radius'] = scale === 1 ? radius : ['*', radius, scale];
      paint['circle-radius-transition'] = { duration: 0 };
    }
    return paint;
  }
  function applyEntrance(progress, scale = progress) {
    for (const layer of recipe.layers)
      if (getOwnedLayer(layer.id))
        for (const [key, value] of Object.entries(entrancePaint(layer, progress, scale)))
          map.setPaintProperty(layer.id, key, value);
  }
  function finishEntrance() {
    if (animationFrame !== null) globalThis.cancelAnimationFrame?.(animationFrame);
    animationFrame = null;
    entranceFinished = true;
    if (!disposed) applyEntrance(1);
  }
  function startEntrance() {
    if (disposed || entranceFinished) return;
    if (motion?.matches || globalThis.document?.hidden) {
      finishEntrance();
      return;
    }
    let start;
    const tick = (now) => {
      if (disposed) return;
      start ??= now;
      const elapsed = now - start,
        progress = Math.min(1, elapsed / introDuration);
      // ElasticOut: one entrance with overshoot, then the exact data-derived radius.
      const scale =
        progress === 0
          ? 0
          : progress === 1
            ? 1
            : Math.pow(2, -10 * progress) * Math.sin((progress * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
      applyEntrance(raise ? progress : Math.min(1, progress / 0.3), scale);
      if (progress < 1) animationFrame = globalThis.requestAnimationFrame(tick);
      else finishEntrance();
    };
    animationFrame = globalThis.requestAnimationFrame(tick);
  }
  const motionChange = () => {
    if (motion.matches) finishEntrance();
  };
  const visibilityChange = () => {
    if (globalThis.document?.hidden) finishEntrance();
  };
  if (animated) {
    motion?.addEventListener?.('change', motionChange);
    globalThis.document?.addEventListener('visibilitychange', visibilityChange);
  }

  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const events = ['style.load', 'styledata', 'sourcedata', 'idle'];
  const report = (error = new Error('Map layer operation failed; check SDK compatibility and data.')) => {
    resolveReady(false);
    onError(error);
  };
  let installationError;
  const install = () => {
    if (disposed || installing || !map.isStyleLoaded()) return;
    installing = true;
    try {
      const source = map.getSource(prefix);
      if (source && source !== ownedSource)
        throw new Error(`Visualization ID conflict: source ${prefix} already exists.`);
      for (const { id } of recipe.layers) {
        if (map.getLayer(id) && !getOwnedLayer(id))
          throw new Error(`Visualization ID conflict: layer ${id} already exists.`);
      }
      if (!source) {
        map.addSource(prefix, { ...recipe.source, data: current });
        ownedSource = map.getSource(prefix);
        if (!ownedSource) throw new Error(`Unable to add visualization source ${prefix}.`);
      }
      if (glyph && !map.hasImage(glyph)) {
        map.addImage(glyph, markerImage(spec.pointShape), { sdf: true });
        glyphAdded = true;
      }
      for (const layer of recipe.layers) {
        if (
          layer.layout?.['text-field'] &&
          map.getStyle?.()?.glyphs?.startsWith('https://tiles.openfreemap.org/')
        )
          layer.layout['text-font'] = ['Noto Sans Regular'];
        if (glyph && layer.type === 'symbol') layer.layout['icon-image'] = glyph;
        if (getOwnedLayer(layer.id)) continue;
        const paint = entranceFinished ? layer.paint : { ...layer.paint, ...entrancePaint(layer, 0) };
        map.addLayer({ ...layer, paint, metadata: { [recipeOwnerKey]: owner } });
        if (!getOwnedLayer(layer.id)) throw new Error(`Unable to add visualization layer ${layer.id}.`);
      }
      installationError = null;
      if (map.isSourceLoaded?.(prefix) !== false) resolveReady(true);
    } catch (error) {
      if (installationError !== error.message) {
        installationError = error.message;
        report(error);
      }
    } finally {
      installing = false;
    }
  };
  const click = (e) => {
    if (disposed) return;
    const ids = recipe.layers.filter((l) => l.type !== 'heatmap' && getOwnedLayer(l.id)).map((l) => l.id);
    const hits = ids.length ? map.queryRenderedFeatures(e.point, { layers: ids }) : [];
    const cluster = hits.find((f) => f.properties?.cluster_id != null);
    if (cluster) {
      const source = getOwnedSource(),
        rev = revision,
        id = cluster.properties.cluster_id;
      const active = () => !disposed && !!source && revision === rev && getOwnedSource() === source;
      onPick({
        count: cluster.properties.point_count,
        loadLeaves: (offset = 0, limit = 50) =>
          new Promise((resolve, reject) => {
            if (!active()) return resolve([]);
            const complete = (error, leaves) => {
              if (!active()) return resolve([]);
              if (error) return reject(Error('Cluster members unavailable'));
              resolve(leaves.map((f) => recipe.lookup.get(f.properties.viz_id)).filter(Boolean));
            };
            if (provider === 'maplibre')
              Promise.resolve()
                .then(() => source.getClusterLeaves(id, limit, offset))
                .then(
                  (leaves) => complete(null, leaves),
                  () => complete(new Error('Cluster members unavailable'))
                );
            else source.getClusterLeaves(id, limit, offset, complete);
          }),
        expand: () => {
          if (!active()) return;
          const complete = (error, zoom) => {
            if (!active()) return;
            if (error) return report();
            map.easeTo(clusterCameraOptions(cluster.geometry.coordinates, zoom));
          };
          if (provider === 'maplibre')
            Promise.resolve()
              .then(() => source.getClusterExpansionZoom(id))
              .then(
                (zoom) => complete(null, zoom),
                () => complete(new Error('Cluster expansion failed'))
              );
          else source.getClusterExpansionZoom(id, complete);
        },
      });
    } else {
      const unique = [...new Set(hits.map((f) => f.properties?.viz_id))];
      const items = unique.map((id) => recipe.lookup.get(id)).filter(Boolean);
      if (items.length) onPick({ items, count: items.length });
    }
  };
  function dispose(removeResources) {
    if (disposed) return;
    disposed = true;
    revision++;
    resolveReady(false);
    finishEntrance();
    if (animated) {
      motion?.removeEventListener?.('change', motionChange);
      globalThis.document?.removeEventListener('visibilitychange', visibilityChange);
    }
    for (const event of events) map.off(event, install);
    map.off('click', click);
    map.off('remove', onRemove);
    try {
      if (removeResources && ownedSource) {
        for (const layer of [...recipe.layers].reverse())
          if (getOwnedLayer(layer.id)) map.removeLayer(layer.id);
        if (glyphAdded && getOwnedSource() && map.hasImage(glyph)) map.removeImage(glyph);
        if (getOwnedSource()) map.removeSource(prefix);
      }
    } finally {
      namespace.release();
    }
  }
  const onRemove = () => dispose(false);
  try {
    for (const event of events) map.on(event, install);
    map.on('click', click);
    map.on('remove', onRemove);
    install();
  } catch (error) {
    dispose(true);
    throw error;
  }
  ready.then((ok) => {
    if (ok && !disposed) startEntrance();
  });
  function applyRecipePaint(layers) {
    for (const layer of layers)
      if (getOwnedLayer(layer.id)) {
        for (const [key, value] of Object.entries(layer.paint)) map.setPaintProperty(layer.id, key, value);
      }
  }
  // Publish new state only after the SDK accepts the data and appearance.
  function replaceRecipe(next, nextData, nextSpec, features) {
    const visible = { ...next.source.data, features };
    const source = getOwnedSource();
    if (!entranceFinished) finishEntrance();
    if (source) {
      source.setData(visible);
      try {
        applyRecipePaint(next.layers);
      } catch (error) {
        source.setData(current);
        applyRecipePaint(recipe.layers);
        throw error;
      }
    }
    data = nextData;
    spec = nextSpec;
    recipe = next;
    current = visible;
    revision++;
  }
  return {
    ready,
    get legend() {
      return recipe.legend;
    },
    get renderedData() {
      return current;
    },
    setTheme(theme) {
      if (disposed) return;
      if (!['dark', 'light'].includes(theme)) throw Error('Unsupported theme');
      const keep = new Set(current.features.map((f) => f.properties.viz_id));
      const next = prepareGlLayer(data, { ...spec, theme }, prefix);
      for (const f of next.source.data.features) f.properties.selected = selected.has(f.properties.viz_id);
      replaceRecipe(
        next,
        data,
        { ...spec, theme },
        next.source.data.features.filter((f) => keep.has(f.properties.viz_id))
      );
    },
    setData(nextData) {
      if (disposed) return;
      const next = prepareGlLayer(nextData, spec, prefix);
      const visible = next.source.data.features.filter((f) =>
        activeFilter(next.lookup.get(f.properties.viz_id))
      );
      for (const f of next.source.data.features) f.properties.selected = selected.has(f.properties.viz_id);
      replaceRecipe(next, nextData, spec, visible);
      return visible.length;
    },
    inspect() {
      const source = !disposed && getOwnedSource();
      const layers = recipe.layers.map((l) => ({
        id: l.id,
        expectedType: l.type,
        actualType: source ? (getOwnedLayer(l.id)?.type ?? null) : null,
      }));
      return {
        id: prefix,
        effect: spec.effect,
        count: current.features.length,
        paused: null,
        destroyed: disposed,
        provider,
        selectedIds: [...selected],
        rendererOwner: 'provider-native',
        sourceId: prefix,
        sourceType: source?.type ?? null,
        layers,
        registered:
          !disposed &&
          source?.type === 'geojson' &&
          layers.every((l) => l.actualType === l.expectedType && l.actualType !== 'custom'),
      };
    },
    setSelected(ids = []) {
      if (disposed) return;
      const next = new Set(ids);
      const mark = (selection) => {
        for (const f of recipe.source.data.features)
          f.properties.selected = selection.has(f.properties.viz_id);
      };
      mark(next);
      try {
        getOwnedSource()?.setData(current);
      } catch (error) {
        mark(selected);
        throw error;
      }
      selected = next;
    },
    setFilter(predicate = () => true) {
      if (disposed) return;
      if (typeof predicate !== 'function') throw Error('Filter must be a function');
      const next = recipe.source.data.features.filter((f) =>
        predicate(recipe.lookup.get(f.properties.viz_id))
      );
      const visible = { type: 'FeatureCollection', features: next };
      getOwnedSource()?.setData(visible);
      activeFilter = predicate;
      current = visible;
      revision++;
      return next.length;
    },
    destroy() {
      dispose(true);
    },
  };
}
