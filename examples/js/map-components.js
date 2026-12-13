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

const dotRules = {"shapes":["circle","square","diamond","hexagon"],"layouts":["grid","staggered"],"ranges":{"size":[1,32],"spacing":[2,64],"opacity":[0,1],"glow":[0,1]},"presets":{"classic":{"shape":"circle","layout":"staggered","size":2.1,"spacing":8,"backgroundColor":"#0a1524","landColor":"#14263a","color":"#84aad0","opacity":0.78,"glow":0},"pixel":{"shape":"square","layout":"grid","size":3,"spacing":5,"backgroundColor":"#3959a4","color":"#86c6dd","opacity":0.68,"glow":0},"white":{"shape":"circle","layout":"grid","size":5.4,"spacing":7,"backgroundColor":"#218ac1","color":"#ffffff","opacity":1,"glow":0},"glow":{"shape":"circle","layout":"staggered","size":2.6,"spacing":6,"backgroundColor":"#20202c","color":["#c49bff","#62b4ff","#a0e5ff","#c49bff"],"opacity":0.98,"glow":0.55}}};

export const DOT_PRESETS = Object.freeze(Object.keys(dotRules.presets));
const dotHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

function dotError(field) {
  throw new TypeError(`Basemap: invalid dots.${field}`);
}

export function normalizeMapDots(input = {}, current) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) dotError('options');
  // A new preset resets all fields. A partial edit keeps the current palette and geometry.
  const reset = Object.hasOwn(input, 'preset');
  const preset = reset ? input.preset : (current?.preset ?? 'classic');
  if (!DOT_PRESETS.includes(preset)) dotError('preset');
  const defaults = current && !reset ? current : dotRules.presets[preset];
  for (const name of Object.keys(input)) {
    if (name !== 'preset' && !Object.hasOwn(dotRules.presets.classic, name)) dotError(name);
  }
  const options = { preset, ...defaults, ...input };
  if (!dotRules.shapes.includes(options.shape)) dotError('shape');
  if (!dotRules.layouts.includes(options.layout)) dotError('layout');
  for (const [key, [min, max]] of Object.entries(dotRules.ranges)) {
    const n = options[key];
    if (!Number.isFinite(n) || n < min || n > max) dotError(key);
  }
  if (!Number.isInteger(options.spacing)) dotError('spacing');
  if (!Object.hasOwn(input, 'spacing') && options.size > options.spacing)
    options.spacing = Math.ceil(options.size * 1.5);
  if (options.size > options.spacing) dotError('size (must not exceed spacing)');
  if (
    Object.hasOwn(input, 'backgroundColor') &&
    !Object.hasOwn(input, 'landColor') &&
    (reset || !current || current.landColor === current.backgroundColor)
  )
    options.landColor = options.backgroundColor;
  if (!Object.hasOwn(options, 'landColor')) options.landColor = options.backgroundColor;
  for (const key of ['backgroundColor', 'landColor']) if (!dotHex(options[key])) dotError(key);
  if (Array.isArray(options.color)) {
    const stops = [...options.color];
    if (stops.length < 2 || stops.length > 8 || !stops.every(dotHex)) dotError('color');
    options.color = stops;
  } else if (!dotHex(options.color)) dotError('color');
  return options;
}

const dotX = (lon) => (lon + 180) / 360;
const dotY = (lat) =>
  0.5 -
  Math.asinh(Math.tan((Math.max(-85.051129, Math.min(85.051129, lat)) * Math.PI) / 180)) / (2 * Math.PI);
const dotLon = (x) => 360 * x - 180;
const dotLat = (y) => (Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI)) * 180) / Math.PI;

// Use Mercator coordinates for the data and the canvas alike. Pad the viewport so a drag
// moves an already drawn texture with the map, instead of rebuilding it for every frame.
function dotBounds(map) {
  const bounds = map.getBounds();
  const world = 512 * 2 ** map.getZoom();
  const pad = 120 / world;
  let west = dotX(bounds.getWest()) - pad;
  let east = dotX(bounds.getEast()) + pad;
  if (east < west) east += 1;
  if (east - west >= 1) {
    west = 0;
    east = 1;
  } else if (map.getRenderWorldCopies?.()) {
    const wrap = Math.floor((west + east) / 2);
    west -= wrap;
    east -= wrap;
  } else {
    west = Math.max(0, west);
    east = Math.min(1, east);
  }
  const north = Math.max(0, dotY(bounds.getNorth()) - pad);
  const south = Math.min(1, dotY(bounds.getSouth()) + pad);
  const coordinates = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ].map(([x, y]) => [dotLon(x), dotLat(y)]);
  return { west, north, world, width: (east - west) * world, height: (south - north) * world, coordinates };
}

// The provider supplies the coastline at every scale. Polygons are tile-clipped, so
// fill each polygon separately to preserve islands and combine overlapping tile buffers.
function waterMask(map, view) {
  const { west, north, world, width, height } = view;
  const mask = document.createElement('canvas');
  const scale = Math.min(1, 2048 / Math.max(width, height));
  mask.width = Math.ceil(width * scale);
  mask.height = Math.ceil(height * scale);
  const g = mask.getContext('2d', { willReadFrequently: true });
  const wraps = [0];
  if (west < 0) wraps.push(-1);
  if (west + width / world > 1) wraps.push(1);
  const trace = (path, wrap) => {
    for (let i = 0; i < path.length; i++) {
      const x = (dotX(path[i][0]) + wrap - west) * world * scale;
      const y = (dotY(path[i][1]) - north) * world * scale;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  };
  for (const feature of map.querySourceFeatures('streets', { sourceLayer: 'water' })) {
    const { type, coordinates } = feature.geometry;
    const polygons = type === 'MultiPolygon' ? coordinates : type === 'Polygon' ? [coordinates] : [];
    for (const polygon of polygons) {
      g.beginPath();
      for (const wrap of wraps) for (const ring of polygon) trace(ring, wrap);
      g.fill('evenodd');
    }
  }
  if (map.getZoom() >= 8) {
    g.lineWidth = scale * Math.min(2, 0.55 + (map.getZoom() - 8) * 0.18);
    g.beginPath();
    for (const feature of map.querySourceFeatures('streets', { sourceLayer: 'waterway' })) {
      const { type, coordinates } = feature.geometry;
      for (const wrap of wraps) {
        if (type === 'LineString') trace(coordinates, wrap);
        if (type === 'MultiLineString') coordinates.forEach((line) => trace(line, wrap));
      }
    }
    g.stroke();
  }
  const stride = mask.width;
  const { data } = g.getImageData(0, 0, stride, mask.height);
  return (x, y) => data[4 * (Math.floor(y * scale) * stride + Math.floor(x * scale)) + 3] >= 128;
}

function addDotMark(g, shape, x, y, r) {
  if (shape === 'square') g.rect(x - r, y - r, 2 * r, 2 * r);
  else if (shape === 'circle') {
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, 2 * Math.PI);
  } else {
    const n = shape === 'diamond' ? 4 : 6;
    g.moveTo(x + r, y);
    for (let k = 1; k < n; k++) {
      const angle = (2 * Math.PI * k) / n;
      g.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
    }
    g.closePath();
  }
}

// Center sampling keeps every mark whole at a coastline. The texture is independent of
// the data collection and never introduces point features, pick targets or labels.
function paintDotMap(canvas, options, view, isWater) {
  const { shape, layout, color, glow, opacity } = options;
  const { width, height, west, north, world } = view;
  // Match device pixels on large maps. Oversample smaller canvases for crisp tiny marks.
  const longest = Math.max(width, height);
  const density = longest <= 1024 ? 2 : Math.max(1, globalThis.devicePixelRatio || 1);
  const scale = Math.min(density, 2, 4096 / longest);
  // At an extreme tilt the far edge can cover millions of projected pixels.
  // Bound the number of marks by the texture's resolution, including on very large displays.
  const size = options.size / Math.min(1, scale),
    spacing = options.spacing / Math.min(1, scale);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const g = canvas.getContext('2d');
  g.scale(canvas.width / width, canvas.height / height);
  g.globalAlpha = opacity;
  if (Array.isArray(color)) {
    const ramp = g.createLinearGradient(0, 0, width, 0);
    color.forEach((stop, i) => ramp.addColorStop(i / (color.length - 1), stop));
    g.fillStyle = ramp;
  } else g.fillStyle = color;
  const top = north * world,
    left = west * world;
  const firstRow = Math.ceil(top / spacing - 0.5);
  for (let j = firstRow; (j + 0.5) * spacing < top + height; j++) {
    const y = (j + 0.5) * spacing - top;
    const offset = layout === 'staggered' ? (j % 2 ? 0.25 : 0.75) : 0.5;
    const start = Math.ceil(left / spacing - offset);
    g.beginPath();
    for (let i = start; (i + offset) * spacing < left + width; i++) {
      const x = (i + offset) * spacing - left;
      if (!isWater(x, y)) addDotMark(g, shape, x, y, size / 2);
    }
    g.fill();
  }
  if (glow && 'filter' in g) {
    g.resetTransform();
    g.globalCompositeOperation = 'destination-over';
    g.globalAlpha = glow;
    g.filter = `blur(${scale * size * 0.75}px)`;
    g.drawImage(canvas, 0, 0);
  }
}

export function dotCanvasSource(map, options) {
  const canvas = document.createElement('canvas');
  let view = dotBounds(map);
  let water = waterMask(map, view);
  paintDotMap(canvas, options, view, water);
  return {
    spec: { type: 'canvas', canvas, coordinates: view.coordinates, animate: false },
    redraw(source, next) {
      if (next) options = next;
      else {
        view = dotBounds(map);
        water = waterMask(map, view);
      }
      paintDotMap(canvas, options, view, water);
      if (!next) source.setCoordinates(view.coordinates);
      // Refresh once. Keeping the source animated would prevent map idle / video capture.
      source.play();
      source.pause();
    },
  };
}


// Native GL basemaps. Custom imagery and elevation resources require explicit attribution.
const basemapOwners = new WeakMap();
function basemapFail(message) {
  throw new TypeError(`Basemap: ${message}`);
}
function basemapUrl(value, { mapbox = false, tiles = false } = {}) {
  if (typeof value !== 'string' || !value.trim() || /\s/.test(value))
    basemapFail('resource URL must be HTTPS');
  if (mapbox && value.startsWith('mapbox:')) {
    if (!/^mapbox:\/\/(?:styles\/[\w.-]+\/[\w.-]+|mapbox\.[\w.-]+)$/.test(value))
      basemapFail('invalid Mapbox resource URL');
  } else {
    let url;
    try {
      url = new URL(value);
    } catch {
      basemapFail('resource URL must be HTTPS');
    }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash)
      basemapFail('resource URL must be HTTPS without credentials or fragments');
  }
  if (tiles && !['{z}', '{x}', '{y}'].every((marker) => value.includes(marker)))
    basemapFail('tile template needs {z}, {x}, and {y} in Web Mercator XYZ order');
  return value;
}
function basemapAttribution(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000)
    basemapFail('source attribution is required');
  const text = value.replace(
    /<a href="([^"]+)"(?: target="_blank")?(?: rel="(?:noopener|noreferrer|noopener noreferrer)")?>([^<>]*)<\/a>/g,
    (_, url, text) => {
      basemapUrl(url);
      return text;
    }
  );
  if (/[<>]/.test(text) || /&(?:lt|gt|#0*6[02]|#x0*3[ce]);/i.test(text))
    basemapFail('attribution supports text and HTTPS links only');
  return value;
}
function basemapNativeImageryStyle(style, provider) {
  if (
    provider === 'mapbox' &&
    ['satellite-v9', 'satellite-streets-v12'].some((name) => style === 'mapbox:' + '//styles/mapbox/' + name)
  )
    return true;
  const url = new URL(style);
  return (
    url.protocol === 'https:' &&
    url.hostname === 'api.maptiler.com' &&
    url.pathname === '/maps/satellite/style.json' &&
    !!url.searchParams.get('key')
  );
}
function basemapSource(raw, { terrain = false, provider } = {}) {
  const keys = [
    'url',
    'tiles',
    'tileSize',
    'attribution',
    'minzoom',
    'maxzoom',
    ...(terrain ? ['encoding', 'exaggeration'] : []),
  ];
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((key) => !keys.includes(key))
  )
    basemapFail('source has unknown fields');
  if (Object.hasOwn(raw, 'url') === Object.hasOwn(raw, 'tiles'))
    basemapFail('provide exactly one source URL or tiles array');
  const result = { ...raw };
  if (Object.hasOwn(raw, 'url')) basemapUrl(raw.url, { mapbox: provider === 'mapbox' });
  else {
    if (!Array.isArray(raw.tiles) || raw.tiles.length < 1 || raw.tiles.length > 8)
      basemapFail('tiles must contain one to eight HTTPS XYZ templates');
    result.tiles = raw.tiles.map((url) => basemapUrl(url, { tiles: true }));
  }
  if (![256, 512, 514].includes(raw.tileSize ?? 256))
    basemapFail('tileSize must match the source: 256, 512, or 514');
  result.tileSize = raw.tileSize ?? 256;
  result.attribution = basemapAttribution(raw.attribution);
  for (const key of ['minzoom', 'maxzoom'])
    if (Object.hasOwn(raw, key) && (!Number.isInteger(raw[key]) || raw[key] < 0 || raw[key] > 24))
      basemapFail('source zoom levels must be integers from 0 to 24');
  if ((raw.minzoom ?? 0) > (raw.maxzoom ?? 24)) basemapFail('minzoom must not exceed maxzoom');
  if (terrain) {
    const encoding = raw.encoding ?? 'mapbox',
      exaggeration = raw.exaggeration ?? 1.5;
    if (!['mapbox', 'terrarium'].includes(encoding) || (provider === 'mapbox' && encoding !== 'mapbox'))
      basemapFail('DEM encoding must be mapbox or terrarium');
    if (provider === 'mapbox' && raw.url !== 'mapbox:' + '//mapbox.mapbox-terrain-dem-v1')
      basemapFail('Mapbox terrain requires the supported Terrain-DEM tileset');
    if (
      typeof exaggeration !== 'number' ||
      !Number.isFinite(exaggeration) ||
      exaggeration <= 0 ||
      exaggeration > 10
    )
      basemapFail('terrain exaggeration must be greater than 0 and up to 10');
    Object.assign(result, { encoding, exaggeration });
  }
  return result;
}

export function normalizeBasemap(config, { provider = 'maplibre', theme = 'dark' } = {}) {
  if (!['maplibre', 'mapbox', 'maptiler'].includes(provider) || !['dark', 'light'].includes(theme))
    basemapFail('unsupported provider or theme');
  config = config ?? {};
  if (
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).some(
      (key) =>
        ![
          'type',
          'style',
          'dots',
          'backgroundColor',
          'styleUrl',
          'imagery',
          'terrain',
          'showHillshade',
        ].includes(key)
    )
  )
    basemapFail('configuration has unknown fields');
  const presetType = config.style === 'satellite' ? 'imagery' : 'vector';
  const type = Object.hasOwn(config, 'type') ? config.type : presetType;
  if (!['vector', 'imagery', 'terrain'].includes(type))
    basemapFail('type must be vector, imagery, or terrain');
  if (type === 'vector' && ['imagery', 'terrain', 'showHillshade'].some((key) => Object.hasOwn(config, key)))
    basemapFail('vector does not accept imagery or terrain options');
  if (type === 'imagery' && ['terrain', 'showHillshade'].some((key) => Object.hasOwn(config, key)))
    basemapFail('use type terrain to combine imagery and elevation');
  if (Object.hasOwn(config, 'showHillshade') && typeof config.showHillshade !== 'boolean')
    basemapFail('showHillshade must be boolean');
  if (Object.hasOwn(config, 'dots') && config.style !== 'dots') basemapFail('dots requires style dots');
  if (Object.hasOwn(config, 'backgroundColor') && config.style !== 'solid')
    basemapFail('backgroundColor is reserved for solid');
  if (Object.hasOwn(config, 'style')) {
    if (
      !MAP_STYLES.includes(config.style) ||
      type !== presetType ||
      provider === 'maptiler' ||
      Object.hasOwn(config, 'styleUrl') ||
      Object.hasOwn(config, 'imagery')
    )
      basemapFail('use a named basemap style on its own, without a conflicting type or custom source');
    const preset = { type, style: config.style };
    if (config.style === 'dots') preset.dots = normalizeMapDots(config.dots);
    if (config.style === 'solid') {
      const color = Object.hasOwn(config, 'backgroundColor')
        ? config.backgroundColor
        : theme === 'dark'
          ? '#0b1220'
          : '#f7f8fa';
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))
        basemapFail('backgroundColor must be #RRGGBB');
      preset.backgroundColor = color;
    }
    return preset;
  }
  let styleUrl = config.styleUrl;
  if (styleUrl === undefined) {
    if (provider === 'maptiler') basemapFail('MapTiler requires an explicit authorized styleUrl');
    styleUrl =
      provider === 'mapbox'
        ? 'mapbox:' +
          '//styles/mapbox/' +
          (type === 'imagery'
            ? 'satellite-streets-v12'
            : type === 'terrain'
              ? 'outdoors-v12'
              : `${theme}-v11`)
        : 'https://tiles.openfreemap.org/styles/' + (theme === 'light' ? 'positron' : 'dark');
  }
  basemapUrl(styleUrl, { mapbox: provider === 'mapbox' });
  const result = { type, styleUrl };
  if (Object.hasOwn(config, 'imagery')) result.imagery = basemapSource(config.imagery, { provider });
  else if (type === 'imagery' && !basemapNativeImageryStyle(styleUrl, provider))
    basemapFail('imagery requires an attributed tile source; vector styles are not satellite imagery');
  if (type === 'terrain') {
    const source =
      config.terrain ??
      (provider === 'mapbox'
        ? {
            url: 'mapbox:' + '//mapbox.mapbox-terrain-dem-v1',
            tileSize: 512,
            encoding: 'mapbox',
            attribution: '© Mapbox',
            exaggeration: 1.5,
          }
        : null);
    result.terrain = basemapSource(source, { terrain: true, provider });
    result.showHillshade = config.showHillshade ?? false;
  }
  return result;
}

// Resolve a complete style for the GL constructor, without sharing mutable SDK objects.
export function createMapStyle(config = {}, { provider = 'maplibre', theme = 'dark' } = {}) {
  const normalized = normalizeBasemap(config, { provider, theme });
  if (normalized.styleUrl) return normalized.styleUrl;
  if (['dark', 'light'].includes(normalized.style))
    return normalizeBasemap({}, { provider, theme: normalized.style }).styleUrl;
  return createPresetStyle(normalized.style, provider, normalized.backgroundColor, normalized.dots);
}

/** Install the dot pattern or native imagery/DEM layers without replacing business data.
 * Initialize new Map({style: createMapStyle(...)}) before applying.
 * ready resolves after registration, not tile loading; video capture must await map idle.
 */
export function applyBasemap(
  map,
  config,
  { provider = 'maplibre', theme = 'dark', id = 'geo-basemap', timeoutMs = 20000 } = {}
) {
  const normalized = normalizeBasemap(config, { provider, theme });
  if (
    !map ||
    typeof map.addSource !== 'function' ||
    typeof map.addLayer !== 'function' ||
    typeof map.on !== 'function'
  )
    basemapFail('a native GL map instance is required');
  if (typeof id !== 'string' || !/^\w[\w-]*$/.test(id))
    basemapFail('id must contain only letters, digits, underscores, and hyphens');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000)
    basemapFail('timeoutMs must be between 1000 and 300000 milliseconds');
  let owners = basemapOwners.get(map);
  if (!owners) {
    owners = new Map();
    basemapOwners.set(map, owners);
  }
  if (owners.has(id)) basemapFail('id already belongs to another basemap controller');
  const ids = {
    dots: `${id}-dots`,
    imagery: `${id}-imagery`,
    raster: `${id}-raster`,
    dem: `${id}-dem`,
    hillshadeSource: `${id}-hillshade-dem`,
    hillshade: `${id}-hillshade`,
  };
  const sources = new Map(),
    layers = new Map();
  let dots,
    dotsDirty = false;
  let disposed = false,
    registered = false,
    installing = false,
    error = null,
    timer,
    settled = false,
    resolveReady,
    rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // Consumers may inspect asynchronous errors instead of awaiting ready; avoid an unhandled rejection.
  ready.catch(() => {});
  const finish = (err) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    err ? rejectReady(err) : resolveReady(controller);
  };
  const source = (key, spec) => {
    const current = map.getSource(key);
    if (current) {
      if (sources.get(key) !== current) basemapFail(`source id collision: ${key}`);
      return;
    }
    map.addSource(key, spec);
    sources.set(key, map.getSource(key));
  };
  const before = () => {
    const style = map.getStyle();
    return style.layers?.find(
      (layer) =>
        layer.type === 'symbol' ||
        layer.type === 'custom' ||
        ['geojson', 'canvas', 'video', 'image'].includes(style.sources?.[layer.source]?.type)
    )?.id;
  };
  const ownsLayer = (key) => {
    const current = map.getLayer(key),
      owned = layers.get(key);
    return (
      !!current &&
      !!owned &&
      current.type === owned.type &&
      current.source === owned.source &&
      sources.get(owned.source) === map.getSource(owned.source)
    );
  };
  const layer = (key, spec) => {
    if (map.getLayer(key)) {
      if (!ownsLayer(key)) basemapFail(`layer id collision: ${key}`);
      return;
    }
    map.addLayer({ id: key, ...spec }, before());
    layers.set(key, { type: spec.type, source: spec.source });
  };
  const demSpec = () => {
    const definition = { ...normalized.terrain };
    delete definition.exaggeration;
    return { type: 'raster-dem', ...definition };
  };
  const ownsResources = () =>
    [...sources].every(([key, owned]) => owned === map.getSource(key)) && [...layers.keys()].every(ownsLayer);
  const terrainReady = () =>
    !normalized.terrain ||
    (map.getTerrain?.()?.source === ids.dem &&
      map.getTerrain?.()?.exaggeration === normalized.terrain.exaggeration);
  const events = ['style.load', 'load', 'styledata', 'sourcedata', 'idle'];
  function syncDotColors(next) {
    // Reloading the constructor's original style must not undo runtime color edits.
    for (const [layer, key, color] of [
      ['base-paper', 'background-color', next.landColor],
      ['base-water', 'fill-color', next.backgroundColor],
      ['base-river', 'line-color', next.backgroundColor],
    ]) {
      if (map.getPaintProperty?.(layer, key) !== color) map.setPaintProperty(layer, key, color);
    }
  }
  function register(event) {
    if (normalized.dots && event?.type === 'sourcedata' && event.sourceId === 'streets') dotsDirty = true;
    if (disposed || installing || !map.isStyleLoaded()) return;
    installing = true;
    try {
      if (normalized.dots && !map.getLayer('base-water')?.metadata?.['mapdataflow:dots']) {
        registered = false;
        return;
      }
      if (registered && ownsResources() && terrainReady()) return;
      if (normalized.dots) {
        if (!map.getSource(ids.dots)) {
          syncDotColors(normalized.dots);
          dots = dotCanvasSource(map, normalized.dots);
          dotsDirty = false;
        } else if (!dots) basemapFail(`source id collision: ${ids.dots}`);
        source(ids.dots, dots.spec);
        layer(ids.dots, { type: 'raster', source: ids.dots, paint: { 'raster-fade-duration': 0 } });
      }
      if (normalized.terrain) {
        const projection = map.getProjection?.()?.type ?? 'mercator';
        if (
          (provider !== 'mapbox' && projection !== 'mercator') ||
          (provider === 'mapbox' && !['mercator', 'globe'].includes(projection))
        )
          basemapFail(
            'terrain requires a supported geographic projection (MapLibre/MapTiler: mercator; Mapbox: mercator or globe)'
          );
      }
      if (normalized.imagery) {
        source(ids.imagery, { type: 'raster', ...normalized.imagery });
        layer(ids.raster, {
          type: 'raster',
          source: ids.imagery,
          paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 },
        });
      }
      if (normalized.terrain) {
        source(ids.dem, demSpec());
        map.setTerrain({ source: ids.dem, exaggeration: normalized.terrain.exaggeration });
        if (normalized.showHillshade) {
          source(ids.hillshadeSource, demSpec());
          layer(ids.hillshade, {
            type: 'hillshade',
            source: ids.hillshadeSource,
            paint: { 'hillshade-exaggeration': 0.4 },
          });
        }
      }
      registered = true;
      error = null;
      finish();
    } catch (err) {
      registered = false;
      error = err;
      finish(err);
    } finally {
      installing = false;
    }
  }
  function invalidateDots() {
    dotsDirty = true;
    map.triggerRepaint();
  }
  function refreshDots() {
    if (!dotsDirty || disposed || installing || !registered || !ownsResources()) return;
    // Zoom and pan can end before the new water tiles arrive. Never sample the previous region.
    if (map.isMoving() || !map.isSourceLoaded('streets')) return;
    dotsDirty = false;
    dots.redraw(sources.get(ids.dots));
  }
  function setDots(options) {
    if (disposed || !registered || !ownsResources()) basemapFail('dot basemap is not ready');
    const current = normalized.dots;
    const next = normalizeMapDots(options, current);
    if (next.landColor !== current.landColor || next.backgroundColor !== current.backgroundColor)
      syncDotColors(next);
    normalized.dots = next;
    dots.redraw(sources.get(ids.dots), next);
  }
  const controller = {
    config: normalized,
    ready,
    ...(normalized.dots && { setDots }),
    inspect() {
      return {
        type: normalized.type,
        style: normalized.style,
        ...(normalized.dots && { dots: structuredClone(normalized.dots) }),
        styleUrl: normalized.styleUrl,
        registered: !disposed && registered && ownsResources() && terrainReady(),
        imagery: normalized.type === 'imagery' || !!normalized.imagery,
        terrain: !!normalized.terrain,
        showHillshade: normalized.showHillshade ?? false,
        error: error?.message ?? null,
      };
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      for (const event of events) map.off(event, register);
      if (normalized.dots) {
        map.off('moveend', invalidateDots);
        map.off('resize', invalidateDots);
        map.off('render', refreshDots);
      }
      if (!settled) finish(Error('Basemap disposed before its style became ready'));
      try {
        if (map.getTerrain?.()?.source === ids.dem && sources.get(ids.dem) === map.getSource(ids.dem))
          map.setTerrain(null);
        for (const key of [...layers.keys()].reverse()) if (ownsLayer(key)) map.removeLayer(key);
        for (const [key, owned] of [...sources].reverse())
          if (map.getSource(key) === owned) map.removeSource(key);
      } finally {
        owners.delete(id);
        registered = false;
      }
    },
  };
  owners.set(id, controller);
  for (const event of events) map.on(event, register);
  if (normalized.dots) {
    map.on('moveend', invalidateDots);
    map.on('resize', invalidateDots);
    map.on('render', refreshDots);
  }
  timer = setTimeout(() => {
    error = Error('Basemap style did not become ready');
    finish(error);
  }, timeoutMs);
  register();
  return controller;
}

// Constructors that require a loaded style can await TileJSON/source initialization.
// This is not a complete tilesLoaded/idle test for screenshots or video capture.
export function waitForBasemapStyle(map, { timeoutMs = 20000 } = {}) {
  if (map.isStyleLoaded()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const events = ['idle', 'sourcedata', 'styledata'],
      cleanup = () => {
        clearTimeout(timer);
        for (const event of events) map.off(event, check);
      },
      check = () => {
        if (map.isStyleLoaded()) {
          cleanup();
          resolve();
        }
      };
    timer = setTimeout(() => {
      cleanup();
      reject(Error('Basemap resources did not become ready'));
    }, timeoutMs);
    for (const event of events) map.on(event, check);
    check();
  });
}

export function optionsFor(effect, options) {
  const {
    data,
    provider = 'maplibre',
    id,
    theme = 'dark',
    onPick = () => {},
    onError = () => {},
    spec = {},
    ...effectOptions
  } = options;
  if (data == null) throw Error(`${effect} requires data`);
  if (typeof onPick !== 'function' || typeof onError !== 'function')
    throw Error('Callbacks must be functions');
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw Error('spec must be an object');
  if (Object.hasOwn(spec, 'provider')) throw Error('Pass provider at the top level, outside the effect spec');
  if (spec?.effect && spec.effect !== effect) throw Error('Viz effect conflicts with spec.effect');
  return { data, provider, id, theme, onPick, onError, spec, effectOptions };
}

export class MapComponent {
  get legend() {
    return this.layer.legend ?? null;
  }
  setData(data) {
    return this.layer.setData(data);
  }
  setFilter(predicate) {
    return this.layer.setFilter(predicate);
  }
  setTheme(theme) {
    return this.layer.setTheme(theme);
  }
  inspect() {
    return { ...this.layer.inspect(), effect: this.constructor.effect };
  }
  destroy() {
    return this.layer.destroy();
  }
}

export function instantiateViz(registry, map, { effect, ...options }) {
  if (!Object.hasOwn(registry, effect)) throw Error(`Unknown visualization: ${effect}`);
  return new registry[effect](map, options);
}

const mapOptionSchema = {"effects":{"points":["pointShape","sizeBy","minRadius","strokeColor","strokeWidth"],"cluster":["clusterRadius","clusterMaxZoom"],"line":["widthBy","minLineWidth","gradient","lineOpacity","lineGlow","widthMaxValue","missingLineWidth"],"fill":["outlineColor","outlineWidth","outlineGlow","labelBy","fillOpacity"],"extrusion":["introDuration"],"bubble":["introDuration"],"heatmap":["colors","heatRadiusStops","heatOpacity"],"pulse":["color","radius","period"],"flight":["duration","trailLength","heightRatio","lineWidth","widthField","minLineWidth","color"],"radar":["radiusMeters","period","sweepAngle","opacity","color"],"hexagon":["scale","cellSize","aggregation","valueField","mode","heightScale","colors","introDuration"],"grid":["scale","cellSize","aggregation","valueField","mode","heightScale","colors","introDuration"],"column":["scale","valueField","radiusMeters","heightScale","sides","colors","introDuration","opacity"],"heat-surface":["scale","weight","valueField","radiusMeters","maxHeight","resolution","colors","introDuration","opacity"],"flow":["duration","trailLength","lineWidth","color","baseColor","opacity"],"track":["duration","loop","lineWidth","color","baseColor","timeField","trackField","maxGap","radius"]},"options":{"scale":["linear","sqrt","log"],"pointShape":["circle","square","diamond"],"sizeBy":["constant","value"],"widthBy":["constant","value"],"mode":["flat","3d"],"weight":["count","value"],"aggregation":["count","sum","mean"],"labelBy":["label","value"],"radius":{"min":0,"exclusive":true,"max":100},"minRadius":{"min":0,"max":100},"strokeWidth":{"min":0,"max":20},"strokeColor":"color","clusterRadius":{"min":1,"max":512,"integer":true},"clusterMaxZoom":{"min":0,"max":23,"integer":true},"minLineWidth":{"min":0,"max":100},"lineWidth":{"min":0,"exclusive":true,"max":100},"gradient":"colors","fillOpacity":{"min":0,"max":1},"outlineColor":"color","outlineWidth":{"min":0,"max":30},"outlineGlow":"boolean","color":"color","baseColor":"color","colors":"colors","radiusMeters":{"min":1,"max":100000},"period":{"min":1000,"max":120000},"sweepAngle":{"min":10,"max":180},"opacity":{"min":0,"max":1},"cellSize":{"min":10,"max":50000},"heightScale":{"min":0,"exclusive":true},"heightRatio":{"min":0,"max":1},"maxHeight":{"min":0,"exclusive":true,"max":1000000},"resolution":{"min":16,"max":256,"integer":true},"sides":{"min":3,"max":64,"integer":true},"introDuration":{"min":0,"max":30000},"duration":{"min":1000,"max":86400000},"trailLength":{"min":0,"exclusive":true,"max":1},"loop":"boolean","maxGap":{"min":0,"exclusive":true},"timeField":"field","trackField":"field","widthField":"field","valueField":"field","lineOpacity":{"min":0,"max":1},"lineGlow":"boolean","widthMaxValue":{"min":0,"exclusive":true},"missingLineWidth":{"min":0,"max":100},"heatRadiusStops":"zoomRadius","heatOpacity":{"min":0,"max":1}}};

// The JS factory and the HTML generator use the same option names and inclusive ranges.
const mapColor = (value) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
function validMapOption(rule, value) {
  if (Array.isArray(rule)) return rule.includes(value);
  if (rule === 'zoomRadius')
    return (
      Array.isArray(value) &&
      value.length >= 2 &&
      value.length <= 25 &&
      value.every(
        (pair, i) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          Number.isFinite(pair[0]) &&
          pair[0] >= 0 &&
          pair[0] <= 24 &&
          (!i || pair[0] > value[i - 1][0]) &&
          Number.isFinite(pair[1]) &&
          pair[1] > 0 &&
          pair[1] <= 100
      )
    );
  if (rule === 'boolean') return typeof value === 'boolean';
  if (rule === 'field')
    return (
      typeof value === 'string' &&
      !!value.trim() &&
      !value.startsWith('__') &&
      !['constructor', 'prototype'].includes(value)
    );
  if (rule === 'color') return mapColor(value);
  if (rule === 'colors')
    return Array.isArray(value) && value.length >= 2 && value.length <= 12 && value.every(mapColor);
  return (
    Number.isFinite(value) &&
    (!rule.integer || Number.isInteger(value)) &&
    (rule.exclusive ? value > rule.min : value >= rule.min) &&
    (rule.max === undefined || value <= rule.max)
  );
}
export function validateMapOptions(effect, spec, strict = false) {
  const fields = mapOptionSchema.effects[effect];
  if (!fields) throw Error('Unknown map effect');
  for (const [key, value] of Object.entries(spec)) {
    if (key === 'deck' && effect === 'flight') continue;
    if (!fields.includes(key)) {
      if (
        strict ||
        (Object.hasOwn(mapOptionSchema.options, key) &&
          !['color', 'lineWidth', 'weight', 'heightScale', 'opacity'].includes(key))
      )
        throw Error(`Unknown ${effect} spec option: ${key}`);
      continue;
    }
    if (effect === 'pulse' && key === 'color' && Array.isArray(value) && value.length) continue;
    if (!validMapOption(mapOptionSchema.options[key], value)) throw Error(`Invalid ${effect} option ${key}`);
  }
  if (
    effect === 'radar' &&
    ((spec.radiusMeters ?? 18000) < 100 ||
      (spec.period ?? 6000) < 2000 ||
      (spec.period ?? 6000) > 30000 ||
      (spec.opacity ?? 0.58) <= 0)
  )
    throw Error('Invalid radar radius, period or opacity');
  if (effect === 'heat-surface' && (!spec.weight || (spec.weight === 'count' && spec.valueField)))
    throw Error('Choose count or value weighting explicitly');
  if (
    effect === 'bubble' &&
    spec.sizeMode !== undefined &&
    !['nonnegative', 'absolute'].includes(spec.sizeMode)
  )
    throw Error('Invalid bubble sizeMode');
  if (
    effect === 'line' &&
    ['minLineWidth', 'widthMaxValue', 'missingLineWidth'].some((key) => key in spec) &&
    spec.widthBy !== 'value'
  )
    throw Error('Width mapping options need widthBy value');
  if (effect === 'heatmap' && spec.heatRadiusStops && spec.heatRadius !== undefined)
    throw Error('Choose heatRadius or heatRadiusStops');
  if (effect === 'points') {
    if (spec.minRadius !== undefined && spec.sizeBy !== 'value') throw Error('minRadius needs sizeBy value');
    if ((spec.minRadius ?? 0) > (spec.pointRadius ?? 5)) throw Error('minRadius exceeds pointRadius');
    if (
      spec.blendMode === 'additive' &&
      ((spec.pointShape ?? 'circle') !== 'circle' || spec.strokeWidth || spec.strokeColor)
    )
      throw Error('Additive points require circles without outlines');
  }
  if (
    (effect === 'line' || effect === 'flight') &&
    (spec.minLineWidth ?? 0) > (spec.lineWidth ?? (effect === 'flight' ? 1.5 : 3))
  )
    throw Error('minLineWidth exceeds lineWidth');
  if (effect === 'line' && spec.gradient && ((spec.colorBy ?? 'constant') !== 'constant' || spec.color))
    throw Error('Choose a path gradient or feature colors');
  if (effect === 'flight' && spec.minLineWidth !== undefined && !spec.widthField)
    throw Error('minLineWidth needs widthField');
}

// Match the WGS84 declarations recognized by profile_geo.normalize_crs.
function declaresWgs84(crs) {
  if (crs == null) return true;
  if (typeof crs === 'object') {
    if (String(crs.type).toUpperCase() === 'EPSG') return String(crs.properties?.code) === '4326';
    if (crs.type !== 'name') return false;
    crs = crs.properties?.name;
  }
  if (typeof crs !== 'string') return false;
  const name = crs.trim().toLowerCase();
  return (
    ['wgs84', 'wgs-84', 'wgs 84', 'crs84', 'ogc:crs84', 'epsg:4326', 'epsg4326'].includes(name) ||
    /^urn:ogc:def:crs:(?:epsg:[^:]*:4326|ogc:[^:]*:crs84)$/.test(name) ||
    /^https?:\/\/www\.opengis\.net\/def\/crs\/(?:epsg\/[^/]+\/4326|ogc\/[^/]+\/crs84)$/.test(name)
  );
}

// OD and itinerary formats may omit metadata. A conflicting declaration always fails.
export function requireWgs84(input, { optional = false } = {}) {
  const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const { metadata = {}, crs } = input ?? {};
  const { dataCrs, source = {} } = metadata ?? {};
  const { crsResolution = {} } = source ?? {};
  if (
    !record(metadata) ||
    (dataCrs !== 'wgs84' && !(optional && dataCrs === undefined)) ||
    !declaresWgs84(crs) ||
    metadata.status === 'needs_crs' ||
    !(record(source) || typeof source === 'string') ||
    !record(crsResolution) ||
    crsResolution.action === 'unresolved'
  ) {
    throw new Error('Input requires verified WGS84 coordinates');
  }
}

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

/** Flight uses deck.gl. Point pulses and scan sectors use provider style layers. */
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


const circumference = 2 * Math.PI * 6371008.8;
const mercator = (p) => [
  (p[0] + 180) / 360,
  0.5 - Math.asinh(Math.tan((p[1] * Math.PI) / 180)) / (2 * Math.PI),
];
export const surfaceColors = ['#275fca', '#13c8e5', '#60e6bd', '#ffdb78', '#fa7862', '#ffecda'];

// Keep the domain, bandwidth and normalization fixed across filters. Binning with
// bilinear splats and separable Gaussian blur avoids a points × pixels loop.
export function surfaceDomain(data, { weight, valueField, radiusMeters, resolution = 120 }) {
  const input = pointFeatures(data, 'HeatSurfaceLayer');
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity,
    valid = 0;
  const samples = input.map((row) => {
    const [x, y] = mercator(row.geometry.coordinates);
    west = Math.min(west, x);
    east = Math.max(east, x);
    north = Math.min(north, y);
    south = Math.max(south, y);
    const v = weight === 'count' ? 1 : valueField ? row.properties[valueField] : row.properties.__viz?.value;
    if (v != null && (!Number.isFinite(v) || v < 0))
      throw Error('Heat values must be finite and nonnegative');
    if (v != null) valid++;
    return [x, y, v ?? 0];
  });
  if (!input.length) throw Error('The surface requires point data');
  if (!valid) throw Error('No valid surface weights');
  const origin = [(west + east) / 2, (north + south) / 2];
  const metres = circumference / Math.cosh(2 * Math.PI * (0.5 - origin[1]));
  const span = Math.max(east - west, south - north) * metres;
  if (span > 1000000 || east - west > 0.5)
    throw Error('Choose a regional extent for a continuous heat surface');
  const radius = radiusMeters ?? Math.max(100, span / 11);
  const step = (span + 2 * radius) / (resolution - 1);
  if (radius < 3 * step) throw Error('Increase surface radius or resolution for this extent');
  return { samples, origin, metres, radius, step, n: resolution };
}

function densityAtNodes({ samples, n, origin, step, metres, radius }, indices) {
  const data = new Float64Array(n * n),
    scratch = new Float64Array(n * n);
  const scale = metres / step,
    offset = (n - 1) * 0.5;
  for (const i of indices) {
    const [mx, my, weight] = samples[i];
    const x = (mx - origin[0]) * scale + offset,
      y = (my - origin[1]) * scale + offset;
    const a = Math.floor(x),
      b = Math.floor(y),
      u = x - a,
      v = y - b,
      base = b * n + a;
    data[base] += (1 - u) * (1 - v) * weight;
    data[base + 1] += u * (1 - v) * weight;
    data[base + n] += (1 - u) * v * weight;
    data[base + n + 1] += u * v * weight;
  }
  const half = Math.floor(radius / step);
  const kernel = Float64Array.from({ length: 2 * half + 1 }, (_, i) =>
    Math.exp(-4.5 * (((i - half) * step) / radius) ** 2)
  );
  function blur(src, dst) {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        let sum = 0;
        for (let j = Math.max(0, x - half); j <= Math.min(n - 1, x + half); j++)
          sum += src[y * n + j] * kernel[half + j - x];
        dst[x * n + y] = sum;
      }
  }
  blur(data, scratch);
  blur(scratch, data);
  return data;
}

export function surfaceMesh(
  domain,
  indices,
  { maxHeight, colors = surfaceColors, scale = 'linear' },
  fullPeak
) {
  const values = densityAtNodes(domain, indices);
  const { n, step, radius, metres } = domain;
  const peak = fullPeak ?? values.reduce((a, b) => Math.max(a, b), 0);
  if (!Number.isFinite(peak)) throw Error('Surface density overflow');
  const height = maxHeight ?? radius * 1.35;
  const ramp = colors.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255));
  const vertices = new Float32Array(n * n * 9),
    triangles = [];
  const level = (i) => (peak > 0 ? metricScale(Math.min(1, values[i] / peak), scale) : 0);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i,
        z = level(k),
        t = z * (ramp.length - 1),
        lo = Math.min(ramp.length - 2, Math.floor(t));
      const color = ramp[lo].map((c, a) => c + (t - lo) * (ramp[lo + 1][a] - c));
      const slopeX = ((level(i ? n * j + i - 1 : k) - level(i < n - 1 ? k + 1 : k)) * height) / (step * 2);
      const slopeY = ((level(j ? k - n : k) - level(j < n - 1 ? k + n : k)) * height) / (step * 2);
      vertices.set(
        [
          ((i - (n - 1) / 2) * step) / metres,
          ((j - (n - 1) / 2) * step) / metres,
          (z * height) / metres,
          ...color,
          slopeX,
          slopeY,
          z,
        ],
        k * 9
      );
      if (i < n - 1 && j < n - 1 && Math.max(z, level(k + 1), level(k + n), level(k + n + 1)) > 0.002)
        triangles.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
    }
  return { vertices, indices: new Uint32Array(triangles), peak, height, scale, origin: domain.origin };
}

// Project the same animated triangles that WebGL draws. Pick the frontmost
// interpolated surface value, never the nearest input event on the ground.
export function pickSurface(mesh, matrix, progress, x, y) {
  const { vertices, indices } = mesh;
  const xy = new Float64Array((vertices.length / 9) * 4);
  for (let i = 0; i < vertices.length / 9; i++) {
    const u = vertices[i * 9],
      v = vertices[i * 9 + 1],
      z = vertices[i * 9 + 2] * progress;
    const calc = (r) => matrix[r] * u + matrix[4 + r] * v + matrix[8 + r] * z + matrix[12 + r];
    const w = calc(3);
    xy.set([calc(0) / w, calc(1) / w, calc(2) / w, 1 / w], i * 4);
  }
  let closest = Infinity,
    result = null;
  for (let k = 0; k < indices.length; k += 3) {
    const a = 4 * indices[k],
      b = 4 * indices[k + 1],
      c = 4 * indices[k + 2];
    const dx = xy[a] - xy[c],
      dy = xy[a + 1] - xy[c + 1],
      ex = xy[b] - xy[c],
      ey = xy[b + 1] - xy[c + 1];
    const det = dx * ey - ex * dy;
    if (Math.abs(det) < 1e-16 || xy[a + 3] <= 0 || xy[b + 3] <= 0 || xy[c + 3] <= 0) continue;
    const u = ((x - xy[c]) * ey - (y - xy[c + 1]) * ex) / det;
    const v = ((y - xy[c + 1]) * dx - (x - xy[c]) * dy) / det,
      w = 1 - u - v;
    if (Math.min(u, v, w) < 0) continue;
    const depth = u * xy[a + 2] + v * xy[b + 2] + w * xy[c + 2];
    if (depth >= closest) continue;
    const p = u * xy[a + 3],
      q = v * xy[b + 3],
      r = w * xy[c + 3];
    const level =
      (p * vertices[indices[k] * 9 + 8] +
        q * vertices[indices[k + 1] * 9 + 8] +
        r * vertices[indices[k + 2] * 9 + 8]) /
      (p + q + r);
    if (level > 0.002) {
      closest = depth;
      result = { relativeIntensity: unscaleMetric(level, mesh.scale), height: level * mesh.height };
    }
  }
  return result;
}


const surfaceVertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 pigment;
layout(location=2) in vec3 normalAndValue;
uniform mat4 camera;
uniform float growth;
out vec3 base;
out vec3 normal;
out float intensity;
void main(){
  gl_Position=camera*vec4(position.xy,position.z*growth,1.);
  base=pigment;
  normal=vec3(normalAndValue.xy*growth,1.);
  intensity=normalAndValue.z;
}`;
const surfaceFragment = `#version 300 es
precision highp float;
in vec3 base;
in vec3 normal;
in float intensity;
uniform float opacity;
out vec4 pixel;
void main(){
  if(intensity<=.002)discard;
  vec3 N=normalize(normal);
  float diffuse=max(0.,dot(N,normalize(vec3(-.52,-.45,.74))));
  float shine=pow(max(0.,dot(N,normalize(vec3(-.26,-.34,.92)))),18.);
  float alpha=opacity*smoothstep(.002,.135,intensity);
  vec3 lit=base*(.66+.44*diffuse)+shine*.15;
  pixel=vec4(min(lit,vec3(1.))*alpha,alpha);
}`;

function surfaceRenderer(gl) {
  if (!gl.createVertexArray) throw Error('The heat surface requires WebGL 2');
  const program = gl.createProgram(),
    vao = gl.createVertexArray(),
    points = gl.createBuffer(),
    triangles = gl.createBuffer();
  function dispose() {
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(points);
    gl.deleteBuffer(triangles);
    gl.deleteProgram(program);
  }
  try {
    for (const [type, code] of [
      [gl.VERTEX_SHADER, surfaceVertex],
      [gl.FRAGMENT_SHADER, surfaceFragment],
    ]) {
      const shader = gl.createShader(type);
      try {
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      } finally {
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  } catch (error) {
    dispose();
    throw error;
  }
  const uniforms = ['camera', 'growth', 'opacity'].map((name) => gl.getUniformLocation(program, name));
  let uploaded;
  return {
    draw(mesh, matrix, growth, opacity) {
      if (!mesh.indices.length) return;
      const cull = gl.isEnabled(gl.CULL_FACE);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      try {
        if (mesh !== uploaded) {
          gl.bindBuffer(gl.ARRAY_BUFFER, points);
          gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
          for (let i = 0; i < 3; i++) {
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
          }
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
          uploaded = mesh;
        }
        gl.uniformMatrix4fv(uniforms[0], false, matrix);
        gl.uniform1f(uniforms[1], growth);
        gl.uniform1f(uniforms[2], opacity);
        gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
      } finally {
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        if (cull) gl.enable(gl.CULL_FACE);
      }
    },
    dispose,
  };
}

export class HeatSurfaceLayer {
  constructor(map, options) {
    const { provider, id, data, theme, onPick, ...settings } = options;
    check(map, provider, id);
    if (map.getLayer(id)) throw Error('Surface ID already exists');
    if (map.getTerrain?.()) throw Error('The heat surface needs a flat Mercator basemap');
    this.map = map;
    this.id = id;
    this.provider = provider;
    this.options = structuredClone(settings);
    this.theme = themeName(theme);
    this.predicate = () => true;
    this.destroyed = false;
    this.growth = 1;
    this.setData(data);
    this.custom = {
      id,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, gl) => {
        this.renderer = surfaceRenderer(gl);
      },
      onRemove: () => {
        this.renderer?.dispose();
        this.renderer = null;
        this.matrix = null;
      },
      render: (_gl, input) => {
        if (this.destroyed || !this.renderer) return;
        const matrix = input.defaultProjectionData?.mainMatrix ?? input;
        // Center in double precision before uploading a relative matrix to WebGL.
        const [x, y] = this.mesh.origin,
          relative = new Float32Array(matrix);
        for (let i = 0; i < 4; i++) relative[12 + i] = matrix[12 + i] + x * matrix[i] + y * matrix[i + 4];
        this.matrix = relative;
        this.renderer.draw(
          this.mesh,
          relative,
          this.growth,
          this.options.opacity ?? (this.theme === 'light' ? 0.88 : 0.96)
        );
      },
    };
    this.remove = () => this.destroy();
    this.click = (event) => {
      if (!this.matrix || this.destroyed || this.options.opacity === 0) return;
      const canvas = map.getCanvas();
      const item = pickSurface(
        this.mesh,
        this.matrix,
        this.growth,
        (2 * event.point.x) / canvas.clientWidth - 1,
        1 - (2 * event.point.y) / canvas.clientHeight
      );
      if (item) onPick(item);
    };
    try {
      map.addLayer(this.custom);
      if (!map.getLayer(id)) throw Error('Surface layer registration failed');
      map.on('remove', this.remove);
      map.on('click', this.click);
      this.stop = animateHeight(this.options.introDuration ?? 1100, (p) => {
        this.growth = p;
        map.triggerRepaint?.();
      });
    } catch (error) {
      this.destroy();
      throw error;
    }
  }
  update(data, domain, predicate, original) {
    const visible = [];
    data.features.forEach((row, i) => {
      if (predicate(row)) visible.push(i);
    });
    const mesh =
      visible.length === data.features.length
        ? original
        : surfaceMesh(domain, visible, this.options, original.peak);
    Object.assign(this, { data, domain, predicate, mesh, original, count: visible.length });
    this.matrix = null;
    this.map.triggerRepaint?.();
    return this.count;
  }
  setData(data) {
    if (this.destroyed) return;
    const copy = structuredClone(data);
    const domain = surfaceDomain(copy, this.options);
    const original = surfaceMesh(domain, domain.samples.keys(), this.options);
    return this.update(copy, domain, this.predicate, original);
  }
  setFilter(predicate = () => true) {
    if (!this.destroyed)
      return this.update(this.data, this.domain, filterPredicate(predicate), this.original);
  }
  setTheme(theme) {
    if (this.destroyed) return;
    this.theme = themeName(theme);
    this.map.triggerRepaint?.();
  }
  inspect() {
    return {
      id: this.id,
      effect: 'heat-surface',
      count: this.count,
      provider: this.provider,
      rendererOwner: 'custom',
      registered: !!this.renderer && !this.destroyed,
      paused: null,
      destroyed: this.destroyed,
      resolution: this.domain.n,
      radiusMeters: this.domain.radius,
      maxHeight: this.mesh.height,
      peak: this.mesh.peak,
      weight: this.options.weight,
      scale: this.options.scale ?? 'linear',
      triangles: this.mesh.indices.length / 3,
      colors: [...(this.options.colors ?? surfaceColors)],
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop?.();
    this.map.off('click', this.click);
    this.map.off('remove', this.remove);
    const current = this.map.getLayer(this.id);
    if (current && (this.renderer || current === this.custom || current.implementation === this.custom))
      this.map.removeLayer(this.id);
    this.renderer?.dispose();
    this.renderer = null;
  }
}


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

// Fixed, full-data color mapping shared by native/official-extension recipes.
const PALETTE = [
  '#22d3ee',
  '#a78bfa',
  '#fbbf24',
  '#fb7185',
  '#34d399',
  '#60a5fa',
  '#f472b6',
  '#a3e635',
  '#fb923c',
  '#2dd4bf',
  '#c084fc',
  '#facc15',
];
const LIGHT_PALETTE = [
  '#0369a1',
  '#7c3aed',
  '#b45309',
  '#be123c',
  '#047857',
  '#1d4ed8',
  '#be185d',
  '#4d7c0f',
  '#c2410c',
  '#0f766e',
  '#9333ea',
  '#a16207',
];
const hex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
export function colorMapping(features, spec) {
  const light = spec.theme === 'light';
  const palette = light ? LIGHT_PALETTE : PALETTE;
  const by = spec.colorBy || (['bubble', 'fill', 'extrusion'].includes(spec.effect) ? 'value' : 'constant');
  if (!['constant', 'value', 'category'].includes(by)) throw Error('Unknown colorBy');
  if (spec.effect === 'heatmap' && by !== 'constant') throw Error('Heatmap uses density colors, not colorBy');
  const scale = spec.colorScale || {},
    missing = spec.missingColor || (light ? '#64748b' : '#94a3b8');
  if (!hex(missing)) throw Error('missingColor must be #RRGGBB');
  const values = features.map((f) => f.properties.value).filter(finite);
  const categories = [...new Set(features.map((f) => f.properties.category).filter((v) => v != null))].sort();
  if (by === 'constant') {
    const color = spec.color || (light ? '#0369a1' : '#22d3ee');
    if (!hex(color)) throw Error('color must be #RRGGBB');
    if (spec.colorScale) throw Error('Constant color does not use a colorScale');
    return { get: () => color, legend: { type: 'constant', entries: [{ label: '位置 / 边界', color }] } };
  }
  let type = scale.type || (by === 'category' ? 'categorical' : 'continuous');
  let domain = scale.domain,
    colors = scale.colors,
    breaks = scale.breaks;
  if (by === 'category') {
    if (type !== 'categorical') throw Error('Category colors require categorical scale');
    domain = domain || categories;
    colors = colors || palette.slice(0, domain.length);
    if (
      !Array.isArray(domain) ||
      !domain.length ||
      domain.some((v) => typeof v !== 'string') ||
      new Set(domain).size !== domain.length ||
      categories.some((v) => !domain.includes(v))
    )
      throw Error('Category domain must include each nonmissing category exactly once');
  } else {
    if (!values.length) throw Error('Color mapping requires finite metric');
    if (!['continuous', 'threshold'].includes(type))
      throw Error('Value colors require continuous or threshold scale');
    const lo = values[0]; // avoid spread limits on large data
    const min = values.reduce((a, b) => Math.min(a, b), lo),
      max = values.reduce((a, b) => Math.max(a, b), lo);
    if (type === 'continuous') {
      domain = domain || (min < 0 && max > 0 ? [-Math.max(-min, max), 0, Math.max(-min, max)] : [min, max]);
      colors =
        colors ||
        (domain.length === 3
          ? light
            ? ['#be123c', '#64748b', '#0369a1']
            : ['#fb7185', '#e2e8f0', '#22d3ee']
          : light
            ? ['#0369a1', '#7c3aed']
            : ['#22d3ee', '#a78bfa']);
      if (
        !Array.isArray(domain) ||
        domain.length < 2 ||
        domain.some((v) => !finite(v)) ||
        (domain.some((v, i) => i && v <= domain[i - 1]) && !(domain.length === 2 && domain[0] === domain[1]))
      )
        throw Error('Continuous domain must be ascending finite stops');
    } else {
      if (
        !Array.isArray(breaks) ||
        !breaks.length ||
        breaks.some((v) => !finite(v)) ||
        breaks.some((v, i) => i && v <= breaks[i - 1])
      )
        throw Error('Threshold breaks must be ascending finite numbers');
      domain = breaks;
    }
  }
  const count = type === 'threshold' ? breaks.length + 1 : domain.length;
  if (!Array.isArray(colors) || colors.length !== count || colors.some((c) => !hex(c)))
    throw Error('Provide one #RRGGBB color per domain stop/category or threshold interval');
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const interpolate = (a, b, t) =>
    '#' +
    rgb(a)
      .map((v, i) =>
        Math.round(v + (rgb(b)[i] - v) * t)
          .toString(16)
          .padStart(2, '0')
      )
      .join('');
  const get = (p) => {
    const value = p[by];
    if (value == null) return missing;
    if (type === 'categorical') return colors[domain.indexOf(value)] ?? missing;
    if (type === 'threshold') return colors[breaks.filter((b) => value >= b).length];
    if (domain[0] === domain.at(-1)) return colors[0];
    if (value <= domain[0]) return colors[0];
    if (value >= domain.at(-1)) return colors.at(-1);
    const i = domain.findIndex((v) => v >= value);
    return interpolate(colors[i - 1], colors[i], (value - domain[i - 1]) / (domain[i] - domain[i - 1]));
  };
  const legendColors = type === 'continuous' && domain[0] === domain.at(-1) ? colors.slice(0, 1) : colors;
  const entries = legendColors.map((color, i) => ({
    color,
    label:
      type === 'threshold'
        ? i === 0
          ? `< ${breaks[0]}`
          : i === breaks.length
            ? `≥ ${breaks[i - 1]}`
            : `${breaks[i - 1]} ≤ x < ${breaks[i]}`
        : String(domain[i]),
  }));
  return {
    get,
    legend: {
      type,
      by,
      domain,
      breaks,
      colors,
      missingColor: missing,
      entries,
      missing: features.filter((f) => f.properties[by] == null).length,
    },
  };
}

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


// Bind the optional renderer once. A regular GL page has no deck.gl dependency.
export function createGlComponents(mountAdditivePoints) {
  class GLViz extends MapComponent {
    constructor(map, options = {}) {
      super();
      const effect = new.target.effect,
        { data, provider, id, theme, onPick, onError, spec, effectOptions } = optionsFor(effect, options);
      if (!['maplibre', 'mapbox'].includes(provider))
        throw Error(`${effect} needs a verified implementation for ${provider}`);
      if (Object.keys(effectOptions).length) throw Error(`${effect} options must be placed in spec`);
      const layerSpec = { ...spec, effect, theme };
      const mount = layerSpec.blendMode === 'additive' ? mountAdditivePoints : mountGlLayer;
      if (!mount) throw Error('This page does not include the additive renderer');
      this.layer = mount(map, data, layerSpec, {
        provider,
        prefix: id,
        defaultPrefix: `geo-${effect}`,
        onError,
        onPick: (result) => {
          if (result.loadLeaves) onPick({ effect, kind: 'cluster', items: [], ...result });
          else onPick({ effect, kind: 'features', ...result });
        },
      });
      this.ready = this.layer.ready;
    }
    setSelected(ids) {
      return this.layer.setSelected(ids);
    }
  }

  class PointsViz extends GLViz {
    static effect = 'points';
  }
  class BubbleViz extends GLViz {
    static effect = 'bubble';
  }
  class ClusterViz extends GLViz {
    static effect = 'cluster';
  }
  class HeatmapViz extends GLViz {
    static effect = 'heatmap';
  }
  class LineViz extends GLViz {
    static effect = 'line';
  }
  class FillViz extends GLViz {
    static effect = 'fill';
  }
  class ExtrusionViz extends GLViz {
    static effect = 'extrusion';
  }

  return Object.freeze({
    points: PointsViz,
    bubble: BubbleViz,
    cluster: ClusterViz,
    heatmap: HeatmapViz,
    line: LineViz,
    fill: FillViz,
    extrusion: ExtrusionViz,
  });
}

// Shared page semantics. Pure functions keep the UI and tests on one contract.
export function formatMetric(value, locale = globalThis.document?.documentElement?.lang || 'zh-CN') {
  if (typeof value !== 'number' || !Number.isFinite(value))
    return locale.startsWith('en') ? 'Not provided' : '未提供';
  return new Intl.NumberFormat(
    locale,
    Math.abs(value) > 0 && Math.abs(value) < 0.001
      ? { maximumSignificantDigits: 3 }
      : { maximumFractionDigits: 3 }
  ).format(value);
}
export function snapshotLabels(features) {
  return [...new Set(features.map((feature) => feature.properties.__viz.snapshot).filter((v) => v != null))];
}
export function matchesFeature(
  feature,
  { category = '', query = '', from = '', to = '', snapshot = '' } = {}
) {
  const v = feature.properties.__viz,
    day = v.time?.slice(0, 10);
  return (
    (!snapshot || v.snapshot === snapshot) &&
    (!category || v.category === category) &&
    (!query || (v.label || feature.id).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) &&
    (!(from || to) || (!!day && (!from || day >= from) && (!to || day <= to)))
  );
}
export function summarizeFeatures(features, aggregation = 'none') {
  const values = features
    .map((f) => f.properties.__viz.value)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: features.length,
    valid: values.length,
    missing: features.length - values.length,
    zero: values.filter((v) => v === 0).length,
    aggregate:
      values.length && aggregation !== 'none' && Number.isFinite(sum)
        ? aggregation === 'mean'
          ? sum / values.length
          : sum
        : null,
  };
}
export function bubbleLegendSamples(maxAbs, maxRadius = 28) {
  return maxAbs > 0
    ? [0.0625, 0.25, 1].map((f) => ({ value: maxAbs * f, radius: maxRadius * Math.sqrt(f) }))
    : [];
}
export function continuousGradient(scale) {
  const [lo, hi] = [scale.domain[0], scale.domain.at(-1)];
  if (lo === hi) return scale.colors[0];
  return `linear-gradient(90deg,${scale.colors.map((c, i) => `${c} ${((scale.domain[i] - lo) / (hi - lo)) * 100}%`).join(',')})`;
}

export function heatLegendGradient(stops) {
  return `linear-gradient(90deg,${stops.map(([value, color]) => `${color} ${value * 100}%`).join(',')})`;
}

const galleryComponents = Object.freeze({...createGlComponents(), ...GL_EFFECTS});
export const createViz = (map, options) => instantiateViz(galleryComponents, map, options);
