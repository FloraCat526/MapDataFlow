/** MapDataFlow — MIT. Frame-addressable map scenes for HTML and Remotion. */
import { requireWgs84 } from '../shared/crs.mjs';
import { normalizeBasemap } from '../shared/basemap.mjs';

const glSettings = ['basemap', 'style', 'interactive', 'timeout'];
export const sceneProviders = new Map([
  ['maplibre', glSettings],
  ['mapbox', [...glSettings, 'token']],
  ['maptiler', [...glSettings, 'apiKey']],
  ['cesium', ['imagery', 'terrain', 'tiles3d', 'ionToken', 'timeout', 'interactive']],
  ['static', ['imageUrl', 'geoBounds', 'attribution', 'baseZoom', 'projection']],
]);
const normalized = new WeakSet();
export const sceneIdPattern = /^[A-Za-z][\w-]*$/;
const clamp = (n) => Math.max(0, Math.min(1, n));
const text = (v, key, max = 2000) => {
  if (v == null) return '';
  if (typeof v !== 'string' || v.length > max)
    throw new Error(`${key} must be text of at most ${max} characters`);
  return v;
};
export const sceneNumber = (v, key, min, max) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw new Error(`${key} must be finite between ${min} and ${max}`);
  return v;
};
const record = (v, key) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${key} must be an object`);
  return v;
};
export function sceneResourceUrl(value, key = 'resource') {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u0020\\]/.test(value))
    throw new Error(`${key} must be an HTTP(S) URL or a relative asset path`);
  const scheme = /^([a-z][\w+.-]*):/i.exec(value);
  if ((scheme && !/^https?$/i.test(scheme[1])) || value.startsWith('//'))
    throw new Error(`${key} must use HTTP(S) or a relative asset path`);
  return value;
}
function coordinate(value, key, provider) {
  if (!Array.isArray(value) || value.length !== 2)
    throw new Error(`${key} must be WGS84 [longitude, latitude]`);
  return [
    sceneNumber(value[0], key, -180, 180),
    sceneNumber(value[1], key, provider === 'cesium' ? -90 : -85, provider === 'cesium' ? 90 : 85),
  ];
}
export function normalizeCamera(value, key, provider) {
  record(value, key);
  const pose = {
    center: coordinate(value.center, `${key}.center`, provider),
    zoom: sceneNumber(value.zoom ?? 8, `${key}.zoom`, 0, 22),
    pitch: sceneNumber(value.pitch ?? 0, `${key}.pitch`, 0, 85),
    bearing: sceneNumber(value.bearing ?? 0, `${key}.bearing`, -360, 360),
  };
  if (provider === 'cesium') pose.height = sceneNumber(value.height ?? 20000, `${key}.height`, 1, 50000000);
  if (provider === 'static' && pose.pitch !== 0)
    throw new Error('Static map scenes support pan, zoom and bearing; pitch must be 0');
  return pose;
}
function keyedList(list, key, convert) {
  if (!Array.isArray(list)) throw new Error(`${key} must be an array`);
  const seen = new Set();
  return list.map((item, index) => {
    record(item, `${key}[${index}]`);
    if (!sceneIdPattern.test(item.id ?? '') || seen.has(item.id))
      throw new Error(`${key} IDs must be unique and URL-safe`);
    seen.add(item.id);
    return convert(item, index);
  });
}

/** Routes are supplied geometry. No routing/geocoding service is called. */
export function normalizeScene(input, { provider: override } = {}) {
  record(input, 'scene');
  if (override !== undefined && input.provider !== undefined && override !== input.provider) {
    throw new Error('Scene provider conflicts with the requested target');
  }
  if (normalized.has(input)) return input;
  const provider = override ?? input.provider ?? 'maplibre';
  if (!sceneProviders.has(provider)) throw new Error('Unknown scene provider');
  if (input.schemaVersion !== 1) throw new Error('scene.schemaVersion must be 1');
  requireWgs84(input);
  const duration = sceneNumber(input.duration ?? 20, 'duration', 0.1, 3600);
  const theme = input.theme ?? 'dark';
  if (!['dark', 'light'].includes(theme)) throw new Error('Scene theme must be dark or light');
  const result = {
    schemaVersion: 1,
    metadata: { ...input.metadata, dataCrs: 'wgs84' },
    provider,
    theme,
    attribution: text(input.attribution, 'attribution', 2000),
    title: text(input.title ?? '地图故事', 'title', 160),
    duration,
    fps: sceneNumber(input.fps ?? 30, 'fps', 1, 120),
    width: sceneNumber(input.width ?? 1920, 'width', 100, 7680),
    height: sceneNumber(input.height ?? 1080, 'height', 100, 7680),
  };
  if (![result.fps, result.width, result.height].every(Number.isInteger))
    throw new Error('fps, width and height must be integers');
  if (input.basemap != null) {
    if (!['maplibre', 'mapbox', 'maptiler'].includes(provider))
      throw new Error('basemap is only available for GL scene providers');
    const missingStyle = provider === 'maptiler' && input.basemap.styleUrl == null;
    result.basemap = normalizeBasemap(
      missingStyle
        ? { ...input.basemap, styleUrl: 'https://api.maptiler.com/maps/dataviz/style.json' }
        : input.basemap,
      { provider, theme }
    );
    if (missingStyle) delete result.basemap.styleUrl;
  }
  result.locations = keyedList(input.locations ?? [], 'locations', (item) => ({
    id: item.id,
    name: text(item.name ?? item.id, 'location.name', 120),
    coordinates: coordinate(item.coordinates, 'location.coordinates', provider),
    description: text(item.description, 'location.description'),
    ...(item.image ? { image: sceneResourceUrl(item.image, 'location.image') } : {}),
  }));
  result.routes = keyedList(input.routes ?? [], 'routes', (item) => {
    if (!Array.isArray(item.coordinates) || item.coordinates.length < 2 || item.coordinates.length > 200000)
      throw new Error('Route requires 2 to 200000 supplied coordinates');
    const coordinates = item.coordinates.map((p) => coordinate(p, 'route.coordinates', provider));
    if (coordinates.some((p, i) => i && Math.abs(p[0] - coordinates[i - 1][0]) > 180))
      throw new Error('Split routes at the antimeridian before displaying');
    const kind = item.kind ?? 'provided';
    if (!['provided', 'schematic'].includes(kind))
      throw new Error('Route kind must be provided or schematic');
    return { id: item.id, coordinates, kind };
  });
  const locations = new Map(result.locations.map((x) => [x.id, x]));
  const routes = new Map(result.routes.map((x) => [x.id, x]));
  result.chapters = keyedList(input.chapters, 'chapters', (item, index) => {
    const start = sceneNumber(item.start, 'chapter.start', 0, duration),
      end = sceneNumber(item.end, 'chapter.end', 0, duration);
    if (end <= start || Math.abs(start - (index ? input.chapters[index - 1].end : 0)) > 1e-6)
      throw new Error('Chapters must be ordered and cover the duration continuously');
    if (item.locationId != null && !locations.has(item.locationId))
      throw new Error('Unknown chapter locationId');
    if (item.routeId != null && !routes.has(item.routeId)) throw new Error('Unknown chapter routeId');
    record(item.camera, 'chapter.camera');
    if (item.camera.followRoute != null && typeof item.camera.followRoute !== 'boolean')
      throw new Error('camera.followRoute must be boolean');
    if (item.camera.followRoute && !item.routeId)
      throw new Error('camera.followRoute requires chapter.routeId');
    const from = normalizeCamera(item.camera.from, 'camera.from', provider),
      to = normalizeCamera(item.camera.to ?? item.camera.from, 'camera.to', provider);
    const progress = item.routeProgress ?? { from: 0, to: 1 };
    record(progress, 'routeProgress');
    return {
      id: item.id,
      start,
      end,
      title: text(item.title, 'chapter.title', 160),
      text: text(item.text, 'chapter.text'),
      locationId: item.locationId ?? null,
      routeId: item.routeId ?? null,
      camera: { from, to, followRoute: item.camera.followRoute ?? false },
      routeProgress: {
        from: sceneNumber(progress.from, 'routeProgress.from', 0, 1),
        to: sceneNumber(progress.to, 'routeProgress.to', 0, 1),
      },
      ...(item.image ? { image: sceneResourceUrl(item.image, 'chapter.image') } : {}),
    };
  });
  if (!result.chapters.length || Math.abs(result.chapters.at(-1).end - duration) > 1e-6)
    throw new Error('Chapters must cover 0 through duration');
  if (!Array.isArray(input.audio ?? [])) throw new Error('audio must be an array');
  result.audio = (input.audio ?? []).map((item) => {
    record(item, 'audio');
    const start = sceneNumber(item.start ?? 0, 'audio.start', 0, duration),
      end = sceneNumber(item.end ?? duration, 'audio.end', 0, duration);
    if (end <= start) throw new Error('Audio end must be after start');
    return {
      src: sceneResourceUrl(item.src, 'audio.src'),
      start,
      end,
      volume: sceneNumber(item.volume ?? 1, 'audio.volume', 0, 1),
    };
  });
  normalized.add(result);
  return result;
}

const mix = (a, b, p) => a + (b - a) * p;
const angleMix = (a, b, p) => a + (((((b - a) % 360) + 540) % 360) - 180) * p;
/** Pure frame sampler: identical input and time always yield identical map state. */
export function sampleScene(input, timeSeconds) {
  const data = normalizeScene(input);
  if (typeof timeSeconds !== 'number' || !Number.isFinite(timeSeconds))
    throw new Error('Scene time must be finite seconds');
  const time = Math.max(0, Math.min(data.duration, timeSeconds));
  const chapter = data.chapters.find((x) => time >= x.start && time < x.end) ?? data.chapters.at(-1);
  const chapterProgress = clamp((time - chapter.start) / (chapter.end - chapter.start));
  // Smoothstep has zero velocity at chapter edges and remains fully frame-addressable.
  const eased = chapterProgress * chapterProgress * (3 - 2 * chapterProgress),
    a = chapter.camera.from,
    b = chapter.camera.to;
  const pose = {
    center: [angleMix(a.center[0], b.center[0], eased), mix(a.center[1], b.center[1], eased)],
    zoom: mix(a.zoom, b.zoom, eased),
    pitch: mix(a.pitch, b.pitch, eased),
    bearing: angleMix(a.bearing, b.bearing, eased),
  };
  pose.center[0] = ((pose.center[0] + 540) % 360) - 180;
  if (data.provider === 'cesium') pose.height = mix(a.height, b.height, eased);
  const route = data.routes.find((x) => x.id === chapter.routeId) ?? null;
  const routeProgress = mix(chapter.routeProgress.from, chapter.routeProgress.to, chapterProgress);
  if (chapter.camera.followRoute && route)
    pose.center = [...partialRoute(route.coordinates, routeProgress).at(-1)];
  const routeStates = new Map();
  for (const c of data.chapters) {
    if (c.start > time) break;
    if (c.routeId)
      routeStates.set(
        c.routeId,
        mix(c.routeProgress.from, c.routeProgress.to, clamp((time - c.start) / (c.end - c.start)))
      );
  }
  return {
    time,
    progress: time / data.duration,
    chapter,
    chapterProgress,
    location: data.locations.find((x) => x.id === chapter.locationId) ?? null,
    route,
    camera: pose,
    routeProgress,
    routeStates: data.routes.map((route) => ({ route, progress: routeStates.get(route.id) ?? 0 })),
  };
}

export function partialRoute(coordinates, fraction) {
  if (fraction <= 0) return [coordinates[0], coordinates[0]];
  if (fraction >= 1) return coordinates.map((p) => [...p]);
  const lengths = coordinates
    .slice(1)
    .map((p, i) =>
      Math.hypot(
        (p[0] - coordinates[i][0]) * Math.cos(((p[1] + coordinates[i][1]) * Math.PI) / 360),
        p[1] - coordinates[i][1]
      )
    );
  let distance = lengths.reduce((sum, n) => sum + n, 0) * fraction;
  const result = [coordinates[0]];
  for (let i = 0; i < lengths.length; i++) {
    if (distance >= lengths[i]) {
      result.push(coordinates[i + 1]);
      distance -= lengths[i];
      if (distance <= 1e-12) return result;
      continue;
    }
    const p = lengths[i] ? distance / lengths[i] : 0;
    result.push([
      mix(coordinates[i][0], coordinates[i + 1][0], p),
      mix(coordinates[i][1], coordinates[i + 1][1], p),
    ]);
    return result;
  }
  return result;
}
