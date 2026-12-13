// Named presets retain each provider’s own data sources, fonts and credentials.
export const MAP_STYLES = Object.freeze([
  'dark',
  'light',
  'minimal',
  'tech-blue',
  'black-gold',
  'solid',
  'satellite',
  'dots',
]);

// The public 2016 layer uses Web Mercator WMTS (row before column). Later years have different terms.
export const SATELLITE_CREDIT =
  '<a href="https://cloudless.eox.at/">EOxCloudless</a> by <a href="https://maps.eox.at/">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016) · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>';

const satelliteBase = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/';
const satelliteProtocol = 'mapdataflow-eox-2016';
const satelliteClients = new WeakMap();

// Return only decoded tiles to GL. Refreshing a never-loaded tile can make the renderer
// try to bind its missing texture. A corrupt image gets one cache-bypassing retry.
async function satelliteImage({ url }, { signal }) {
  const path = url.slice(satelliteProtocol.length + 3);
  if (!/^\d{1,2}\/\d+\/\d+\.jpg$/.test(path)) throw Error('Invalid satellite tile path');
  for (const cache of ['default', 'reload']) {
    const response = await fetch(satelliteBase + path, { signal, credentials: 'omit', cache });
    if (!response.ok)
      throw Object.assign(new Error('Satellite tile request failed'), { status: response.status });
    const blob = await response.blob();
    try {
      const data = await createImageBitmap(blob);
      if (signal.aborted) {
        data.close();
        signal.throwIfAborted();
      }
      return {
        data,
        cacheControl: response.headers.get('cache-control'),
        expires: response.headers.get('expires'),
      };
    } catch (error) {
      if (cache === 'reload' || signal.aborted || error.name !== 'InvalidStateError') throw error;
    }
  }
}

// Scope the protocol to our own MapLibre maps and only transform the preset's tile URLs.
function bindSatelliteRequests(map, sdk) {
  if (
    !sdk?.addProtocol ||
    !sdk.removeProtocol ||
    !map.setTransformRequest ||
    typeof createImageBitmap !== 'function'
  )
    return;
  const clients = satelliteClients.get(sdk) ?? 0;
  if (!clients) sdk.addProtocol(satelliteProtocol, satelliteImage);
  satelliteClients.set(sdk, clients + 1);
  map.setTransformRequest((url, type) => ({
    url:
      type === 'Tile' && url.startsWith(satelliteBase)
        ? satelliteProtocol + '://' + url.slice(satelliteBase.length)
        : url,
  }));
  map.once('remove', () => {
    const remaining = satelliteClients.get(sdk) - 1;
    if (remaining) satelliteClients.set(sdk, remaining);
    else {
      sdk.removeProtocol(satelliteProtocol);
      satelliteClients.delete(sdk);
    }
  });
}

const mapPalettes = {
  minimal: {
    paper: '#f6f5f1',
    water: '#d8e3e9',
    park: '#e5ebe2',
    block: '#ebeae6',
    street: '#deded9',
    arterial: '#ffffff',
    bank: '#c3d4dc',
    text: '#657580',
    halo: '#fcfbf8',
  },
  'tech-blue': {
    paper: '#102642',
    water: '#061426',
    park: '#123146',
    block: '#17334f',
    street: '#214160',
    arterial: '#36658b',
    bank: '#217293',
    text: '#93bdd7',
    halo: '#0b1b30',
  },
  'black-gold': {
    paper: '#1d1c1c',
    water: '#0e1014',
    park: '#282823',
    block: '#2d2926',
    street: '#39332e',
    arterial: '#756042',
    bank: '#8c704b',
    text: '#d3b789',
    halo: '#151516',
  },
};

// A fresh GL style on every call. No CSS filters, tile proxies or mutable shared layers.
export function createPresetStyle(style, provider, backgroundColor, dots) {
  const commercial = provider === 'mapbox';
  const glyphs = commercial
    ? 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf'
    : 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
  const base = (color) => ({ id: 'base-paper', type: 'background', paint: { 'background-color': color } });
  if (style === 'solid') return { version: 8, glyphs, sources: {}, layers: [base(backgroundColor)] };
  if (style === 'satellite') {
    if (commercial) return 'mapbox://styles/mapbox/satellite-v9';
    return {
      version: 8,
      glyphs,
      sources: {
        satellite: {
          type: 'raster',
          tiles: [satelliteBase + '{z}/{y}/{x}.jpg'],
          attribution: SATELLITE_CREDIT,
          tileSize: 256,
          minzoom: 0,
          maxzoom: 14,
        },
      },
      layers: [
        base('#0a1726'),
        {
          id: 'base-satellite',
          type: 'raster',
          source: 'satellite',
          paint: { 'raster-fade-duration': 0, 'raster-brightness-max': 0.92, 'raster-saturation': -0.12 },
        },
      ],
    };
  }
  const sources = {
    streets: {
      type: 'vector',
      url: commercial ? 'mapbox://mapbox.mapbox-streets-v8' : 'https://tiles.openfreemap.org/planet',
    },
  };
  const p = mapPalettes[style];
  const classFilter = (...values) => ['in', ['get', 'class'], ['literal', values]];
  const fill = (id, source, color, minzoom, filter) => ({
    id,
    type: 'fill',
    source: 'streets',
    'source-layer': source,
    minzoom,
    ...(filter ? { filter } : {}),
    paint: { 'fill-color': color },
  });
  const line = (id, source, color, minzoom, widths, filter) => ({
    id,
    type: 'line',
    source: 'streets',
    'source-layer': source,
    minzoom,
    ...(filter ? { filter } : {}),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], ...widths] },
  });
  if (style === 'dots') {
    const ocean = dots.backgroundColor;
    return {
      version: 8,
      transition: { duration: 0, delay: 0 },
      glyphs,
      sources,
      layers: [
        base(dots.landColor),
        { ...fill('base-water', 'water', ocean, 0), metadata: { 'mapdataflow:dots': true } },
        line('base-river', 'waterway', ocean, 8, [8, 0.55, 14, 1.6, 18, 4]),
      ],
    };
  }
  const roads = commercial ? 'road' : 'transportation';
  const labels = (id, minzoom, maxzoom, size, filter) => ({
    id,
    type: 'symbol',
    source: 'streets',
    'source-layer': commercial ? 'place_label' : 'place',
    minzoom,
    maxzoom,
    filter,
    layout: {
      'text-field': ['coalesce', ['get', 'name'], ['get', 'name_en'], ''],
      'text-font': [commercial ? 'DIN Pro Regular' : 'Noto Sans Regular'],
      'text-size': size,
      'text-padding': 9,
      'text-letter-spacing': 0.04,
      'symbol-sort-key': ['to-number', ['get', commercial ? 'symbolrank' : 'rank'], 100],
    },
    paint: { 'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.25 },
  });
  const major = ['motorway', 'trunk', 'primary'];
  const local = [
    'secondary',
    'tertiary',
    'minor',
    'street',
    'street_limited',
    'residential',
    'service',
    'unclassified',
  ];
  const city = commercial ? ['==', ['get', 'type'], 'city'] : classFilter('city');
  return {
    version: 8,
    glyphs,
    sources,
    layers: [
      base(p.paper),
      fill(
        'base-green',
        commercial ? 'landuse' : 'landcover',
        p.park,
        6,
        classFilter('wood', 'grass', 'park', 'forest', 'national_park', 'scrub')
      ),
      fill('base-block', 'building', p.block, 13),
      line('base-coast', 'water', p.bank, 0, [0, 0.45, 9, 1, 15, 2]),
      fill('base-water', 'water', p.water, 0),
      line('base-river', 'waterway', p.water, 7, [7, 0.6, 13, 2.5, 18, 7]),
      line('base-local', roads, p.street, 9, [9, 0.22, 11, 0.65, 14, 1.2, 18, 4], classFilter(...local)),
      line('base-road', roads, p.arterial, 5, [5, 0.32, 10, 0.64, 14, 1.8, 18, 5], classFilter(...major)),
      labels('base-country', 1, 5, 13, classFilter('country')),
      labels('base-city', 4, 13, 12, city),
      labels(
        'base-town',
        10,
        19,
        11,
        commercial
          ? classFilter('neighbourhood', 'settlement_subdivision')
          : classFilter('town', 'suburb', 'neighbourhood')
      ),
    ],
  };
}

// Call immediately after creating a MapDataFlow-owned GL map, before its first style loads.
export function bindBasemapResources(map, provider = 'maplibre', config, sdk) {
  if (config?.style === 'dots') return;
  if (provider === 'maplibre' && config?.style === 'satellite') {
    bindSatelliteRequests(map, sdk);
    return;
  }
  if (provider !== 'maplibre' || typeof map?.getImage !== 'function' || typeof map.addImage !== 'function')
    return;
  // The hosted dark style asks for a dashed city marker but its sprite uses an underscore.
  function missing({ id }) {
    if (id !== 'circle-11' || map.hasImage(id)) return;
    const sprite = map.getStyle()?.sprite;
    const urls = Array.isArray(sprite) ? sprite.map((item) => item.url) : [sprite];
    if (!urls.some((url) => url?.startsWith('https://tiles.openfreemap.org/sprites/'))) return;
    const symbol = map.getImage('circle_11');
    if (symbol?.data)
      map.addImage(id, symbol.data, { pixelRatio: symbol.pixelRatio ?? 1, sdf: !!symbol.sdf });
  }
  map.on('styleimagemissing', missing);
  map.once('remove', () => map.off('styleimagemissing', missing));
}
