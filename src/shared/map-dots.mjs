import dotRules from './map-dots.json' with { type: 'json' };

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
