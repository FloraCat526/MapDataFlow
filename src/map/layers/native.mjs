// Provider-native vector layers. Geometry has already been converted to the target SDK's CRS.
import { validateMapOptions } from '../options.mjs';
import { colorMapping } from '../color-scale.mjs';
import { mountExtensionLayer } from './extensions.mjs';

function nativeDot(color, radius, opacity) {
  const size = 2 * radius + 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="50%" cy="50%" r="${radius}" fill="${color}" opacity="${opacity}" stroke="white"/></svg>`;
  return 'data:image/svg+xml;base64,' + btoa(svg);
}

function nativeGeometry(spec) {
  if (spec.effect === 'points' || spec.effect === 'bubble') return 'Point';
  if (spec.effect === 'line') return 'LineString';
  if (spec.effect === 'fill') return 'Polygon';
  throw Error('Unsupported native map effect');
}

// Keep all pieces of a Multi* geometry linked to the original record for filtering and picking.
function nativeParts(features, kind) {
  return features.flatMap((feature) => {
    const { type, coordinates } = feature.geometry;
    if (type === kind) return [{ feature, coordinates }];
    if (type !== 'Multi' + kind) throw Error('Geometry does not match the selected layer');
    return coordinates.map((part) => ({ feature, coordinates: part }));
  });
}

function drawGoogle(context) {
  const { SDK, map, features, kind, colorOf, pick, cleanup, radiusOf, widthOf, opacity } = context;
  const layer = new SDK.Data();
  cleanup.push(() => layer.setMap(null));
  const lookup = new Map(features.map((f) => [f.id, f]));
  const source = (feature) => lookup.get(String(feature.getId()));
  layer.addGeoJson({ type: 'FeatureCollection', features });
  const listener = layer.addListener('click', (event) => pick(source(event.feature)));
  cleanup.push(() => listener.remove());
  function show(ids) {
    layer.setStyle((feature) => {
      const row = source(feature);
      const color = colorOf(row);
      const visible = ids.has(row.id);
      if (kind === 'Point')
        return {
          visible,
          icon: {
            path: SDK.SymbolPath.CIRCLE,
            scale: radiusOf(row),
            fillColor: color,
            fillOpacity: opacity,
            strokeColor: '#ffffff',
            strokeOpacity: opacity,
            strokeWeight: 1,
          },
        };
      return {
        visible,
        strokeColor: color,
        strokeOpacity: opacity,
        strokeWeight: widthOf(row),
        fillColor: color,
        fillOpacity: opacity,
      };
    });
  }
  layer.setMap(map);
  return show;
}

function drawTencent(context) {
  const { SDK, map, parts, kind, colorOf, pick, cleanup, radiusOf, widthOf, opacity } = context;
  const styles = {};
  const latLng = ([lng, lat]) => new SDK.LatLng(lat, lng);
  const geometries = parts.map(({ feature, coordinates }, index) => {
    const color = colorOf(feature);
    const radius = Math.round(radiusOf(feature)),
      width = Math.max(1, Math.round(widthOf(feature)));
    const styleId = 'viz' + color.slice(1) + '-' + (kind === 'Point' ? radius : width);
    if (!styles[styleId]) {
      const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
      const rgba = `rgba(${rgb.join(',')},${opacity})`;
      const size = radius * 2 + 2;
      if (kind === 'Point') {
        styles[styleId] = new SDK.MarkerStyle({
          width: size,
          height: size,
          anchor: { x: size / 2, y: size / 2 },
          src: nativeDot(color, radius, opacity),
        });
      } else if (kind === 'LineString') {
        styles[styleId] = new SDK.PolylineStyle({ color: rgba, width: Math.max(1, Math.round(width)) });
      } else {
        styles[styleId] = new SDK.PolygonStyle({
          color: rgba,
          borderColor: rgba,
          borderWidth: Math.max(1, Math.round(width)),
        });
      }
    }
    const geometry = { id: String(index), styleId };
    if (kind === 'Point') geometry.position = latLng(coordinates);
    else
      geometry.paths =
        kind === 'LineString' ? coordinates.map(latLng) : coordinates.map((ring) => ring.map(latLng));
    return geometry;
  });
  const Type =
    kind === 'Point' ? SDK.MultiMarker : kind === 'LineString' ? SDK.MultiPolyline : SDK.MultiPolygon;
  const layer = new Type({ map, styles, geometries });
  cleanup.push(() => layer.setMap(null));
  const click = (event) => pick(parts[event.geometry?.id]?.feature);
  layer.on('click', click);
  cleanup.push(() => layer.off('click', click));
  return (ids) => layer.setGeometries(geometries.filter((_, i) => ids.has(parts[i].feature.id)));
}

function drawOverlays(context) {
  const { SDK, map, provider, parts, kind, colorOf, pick, cleanup, radiusOf, widthOf, opacity } = context;
  const baidu = provider === 'baidu';
  const point = ([lng, lat]) => (baidu ? new SDK.Point(lng, lat) : new SDK.LngLat(lng, lat));
  const overlays = parts.map(({ feature, coordinates }) => {
    const color = colorOf(feature);
    const radius = radiusOf(feature),
      width = widthOf(feature);
    const style = {
      strokeColor: color,
      strokeWeight: width,
      strokeOpacity: opacity,
      fillColor: color,
      fillOpacity: opacity,
    };
    let shape;
    if (kind === 'Point' && baidu) {
      const size = 2 * radius + 2;
      const icon = new SDK.Icon(nativeDot(color, radius, opacity), new SDK.Size(size, size), {
        anchor: new SDK.Size(size / 2, size / 2),
      });
      shape = new SDK.Marker(point(coordinates), { icon });
    } else if (kind === 'Point') {
      shape = new SDK.CircleMarker({
        ...style,
        center: point(coordinates),
        radius,
        strokeWeight: 1,
        strokeColor: '#ffffff',
      });
    } else {
      const Type = kind === 'Polygon' ? SDK.Polygon : SDK.Polyline;
      const path = kind === 'Polygon' ? coordinates.map((ring) => ring.map(point)) : coordinates.map(point);
      // GL compatibility mode accepts a flat path for simple polygons and an array of rings for holes.
      shape = baidu
        ? new Type(kind === 'Polygon' && path.length === 1 ? path[0] : path, style)
        : new Type({ ...style, path });
    }
    const click = () => pick(feature);
    if (baidu) {
      map.addOverlay(shape);
      cleanup.push(() => map.removeOverlay(shape));
      shape.addEventListener('click', click);
      cleanup.push(() => shape.removeEventListener('click', click));
    } else {
      map.add(shape);
      cleanup.push(() => map.remove(shape));
      shape.on('click', click);
      cleanup.push(() => shape.off('click', click));
    }
    return shape;
  });
  return (ids) =>
    overlays.forEach((overlay, i) => {
      if (ids.has(parts[i].feature.id)) overlay.show();
      else overlay.hide();
    });
}

export function mountNativeLayer({ provider, map, SDK, data, spec, onPick = () => {}, extension }) {
  if (!map || !SDK || !['amap', 'baidu', 'google', 'tencent'].includes(provider)) {
    throw Error('A compatible provider map and SDK are required');
  }
  const targetCrs = data?.metadata?.dataCrs;
  const validCrs = {
    google: ['wgs84'],
    amap: ['gcj02', 'wgs84'],
    baidu: ['bd09', 'wgs84'],
    tencent: ['gcj02', 'wgs84'],
  };
  if (!validCrs[provider].includes(targetCrs) || data.metadata.status === 'needs_crs') {
    throw Error('Native layers require coordinates verified for the selected provider');
  }
  if (spec.effect === 'heatmap') {
    if (!['amap', 'baidu'].includes(provider)) throw Error('Unsupported heatmap provider');
    const plugin = extension ?? (provider === 'amap' ? globalThis.Loca : globalThis.mapvgl);
    const layer = mountExtensionLayer({
      provider,
      map,
      SDK: plugin,
      data,
      spec,
      targetCrs,
      coordinateEvidence: 'Normalized target CRS',
      onPick,
    });
    const labels = spec.locale === 'en' ? ['Low', 'Medium', 'High'] : ['低', '中', '高'];
    const entries = ['#312e81', '#22d3ee', '#fb7185'].map((color, i) => ({ label: labels[i], color }));
    return { ...layer, ready: Promise.resolve(true), legend: { type: 'density', entries } };
  }
  const kind = nativeGeometry(spec);
  validateMapOptions(spec.effect, spec);
  const unsupported = [
    'pointShape',
    'strokeColor',
    'strokeWidth',
    'glow',
    'glowIntensity',
    'glowRadius',
    'blendMode',
    'gradient',
    'lineGlow',
    'lineOpacity',
    'outlineColor',
    'outlineMode',
    'outlineWidth',
    'outlineGlow',
    'labelBy',
    'fillOpacity',
    'introDuration',
    'bubbleEntrance',
  ];
  if (unsupported.some((key) => Object.hasOwn(spec, key)))
    throw Error('Unsupported native appearance option');

  const features = data.features;
  if (!features?.length) throw Error('Native layers require features');
  const allIds = new Set(features.map((f) => f.id));
  if (allIds.size !== features.length || features.some((f) => typeof f.id !== 'string')) {
    throw Error('Native layers require unique string feature IDs');
  }
  const parts = nativeParts(features, kind);
  const bubble = spec.effect === 'bubble';
  const radius = bubble ? (spec.maxRadius ?? 28) : (spec.pointRadius ?? 5);
  const width = spec.lineWidth ?? (kind === 'Polygon' ? 1 : 3);
  const opacity = spec.opacity ?? (kind === 'Polygon' ? 0.64 : 0.9);
  if (
    ![radius, width, opacity].every(Number.isFinite) ||
    radius <= 0 ||
    radius > (bubble ? 100 : 64) ||
    width <= 0 ||
    width > 100 ||
    opacity < 0 ||
    opacity > 1
  )
    throw Error('Invalid native layer style');
  const properties = (feature) => feature.properties?.__viz ?? {};
  const values = features.map((feature) => properties(feature).value).filter(Number.isFinite);
  const sized = bubble || spec.sizeBy === 'value' || spec.widthBy === 'value';
  if (sized && !values.length) throw Error('No finite metric on rendered features');
  if (
    sized &&
    values.some((v) => v < 0) &&
    !(bubble && spec.sizeMode === 'absolute' && (spec.colorBy ?? 'value') === 'value')
  )
    throw Error('Negative sizes require absolute bubbles with value coloring');
  const maximum = values.reduce((high, value) => Math.max(high, Math.abs(value)), 0);
  const unit = (feature) => {
    const value = properties(feature).value;
    return maximum > 0 && Number.isFinite(value) ? Math.abs(value) / maximum : 0;
  };
  function radiusOf(feature) {
    const v = properties(feature).value;
    if (bubble) return !Number.isFinite(v) ? 4 : v === 0 ? 3 : radius * Math.sqrt(unit(feature));
    const lower = spec.minRadius ?? 0;
    return spec.sizeBy === 'value' ? lower + (radius - lower) * Math.sqrt(unit(feature)) : radius;
  }
  function widthOf(feature) {
    const lower = spec.minLineWidth ?? 0;
    if (spec.widthBy !== 'value') return width;
    const v = properties(feature).value;
    if (!Number.isFinite(v)) return spec.missingLineWidth ?? lower;
    const upper = spec.widthMaxValue ?? maximum;
    return lower + (width - lower) * (upper ? Math.min(1, v / upper) : 0);
  }
  const mapping = colorMapping(
    features.map((f) => ({ properties: properties(f) })),
    spec
  );
  const cleanup = [];
  let visible = allIds;
  let destroyed = false;
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const release of cleanup.reverse()) {
      try {
        release();
      } catch {
        /* A detached map must not block releasing remaining overlays. */
      }
    }
    cleanup.length = 0;
  }
  function pick(feature) {
    if (!destroyed && feature && visible.has(feature.id)) {
      onPick({ effect: spec.effect, kind: 'features', items: [feature], count: 1 });
    }
  }
  const context = {
    provider,
    map,
    SDK,
    features,
    parts,
    kind,
    radiusOf,
    widthOf,
    opacity,
    cleanup,
    pick,
    colorOf: (feature) => mapping.get(properties(feature)),
  };
  let show;
  try {
    const draw = provider === 'google' ? drawGoogle : provider === 'tencent' ? drawTencent : drawOverlays;
    show = draw(context);
    if (provider === 'google') show(visible);
  } catch {
    destroy();
    throw Error('Provider layer creation failed. Check SDK compatibility and geometry.');
  }
  return {
    ready: Promise.resolve(true),
    legend: {
      ...mapping.legend,
      ...(sized
        ? {
            maximum: spec.widthMaxValue ?? maximum,
            maxRadius: kind === 'Point' ? radius : undefined,
            unit: spec.unit,
          }
        : {}),
    },
    inspect: () => ({
      provider,
      targetCrs,
      effect: spec.effect,
      rendererOwner: 'provider-native',
      count: destroyed ? 0 : visible.size,
      registered: !destroyed,
      destroyed,
      verification: 'pending-browser',
    }),
    setFilter(predicate) {
      if (destroyed) return 0;
      const ids = predicate == null ? allIds : new Set(features.filter(predicate).map((f) => f.id));
      try {
        show(ids);
      } catch {
        // A provider may fail after applying only part of a visibility update.
        try {
          show(visible);
        } catch {
          destroy();
        }
        throw Error('Provider filter update failed. Check the SDK and map state.');
      }
      visible = ids;
      return visible.size;
    },
    destroy,
  };
}
