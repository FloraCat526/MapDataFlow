import { bindBasemapResources } from '../shared/map-styles.mjs';
import { applyBasemap, createMapStyle, normalizeBasemap } from '../shared/basemap.mjs';
import { createNativeMap } from './native-map.mjs';
import { mountBrowserMap } from './map-view.mjs';
import { loadProviderScript, providerAsset } from './sdk.mjs';

// Standalone native pages start at native-map.mjs. GL maps have their own CSS and style model.
const glStyles = new Map();

function loadStyle(url) {
  if (glStyles.has(url.href)) return glStyles.get(url.href);
  const promise = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    const finish = (failed) => {
      clearTimeout(timer);
      link.onload = link.onerror = null;
      if (!failed) return resolve();
      link.remove();
      reject(Error('Could not load map CSS'));
    };
    const timer = setTimeout(() => finish(true), 25000);
    link.href = url.href;
    link.rel = 'stylesheet';
    link.onload = () => finish(false);
    link.onerror = () => finish(true);
    document.head.appendChild(link);
  });
  glStyles.set(url.href, promise);
  promise.catch(() => glStyles.delete(url.href));
  return promise;
}

async function loadGL(provider, config) {
  const mapbox = provider === 'mapbox';
  const fields = ['style', 'cssUrl', 'sdkUrl', 'region'];
  if (mapbox) fields.push('token');
  if (Object.keys(config).some((field) => !fields.includes(field))) throw Error('Unknown GL setting');
  if (mapbox && (typeof config.token !== 'string' || !config.token.startsWith('pk.'))) {
    throw Error('A public browser token is required');
  }
  const base = mapbox
    ? 'https://api.mapbox.com/mapbox-gl-js/v3.28.1/mapbox-gl'
    : 'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl';
  const url = providerAsset(config.sdkUrl ?? base + '.js');
  const css = providerAsset(config.cssUrl ?? base + '.css');
  const [SDK] = await Promise.all([
    loadProviderScript(provider, url, () => (mapbox ? globalThis.mapboxgl : globalThis.maplibregl)),
    loadStyle(css),
  ]);
  return SDK;
}

function glView({ provider, config, theme, SDK, container, initial, basemap, cleanups }) {
  const style = config.style ?? createMapStyle(basemap, { provider, theme });
  const map = new SDK.Map({
    container,
    style,
    ...initial,
    pitch: 0,
    bearing: 0,
    renderWorldCopies: false,
    dragRotate: false,
    touchPitch: false,
    ...(provider === 'mapbox' ? { accessToken: config.token, projection: 'mercator' } : {}),
  });
  bindBasemapResources(map, provider, basemap, SDK);
  let controller;
  return {
    map,
    ready: 'load',
    error: 'error',
    check: () => map.loaded(),
    events: ['move', 'zoom', 'resize', 'moveend', 'zoomend', 'render'],
    project: (point) => map.project(point),
    move: (next) => map.jumpTo(next),
    async afterLoad() {
      if (!basemap?.imagery && !basemap?.terrain && basemap?.style !== 'dots') return;
      controller = applyBasemap(map, basemap, { provider, theme });
      cleanups.push(() => controller.destroy());
      await controller.ready;
    },
    ...(basemap.dots && { setDots: (options) => controller.setDots(options) }),
    start() {
      map.touchZoomRotate?.disableRotation?.();
      map.keyboard?.disableRotation?.();
    },
  };
}

export function createProviderMap(host, options = {}) {
  const { provider = 'maplibre', basemap, config = {} } = options;
  if (provider !== 'maplibre' && provider !== 'mapbox') {
    if (
      basemap !== undefined &&
      (!basemap ||
        typeof basemap !== 'object' ||
        Array.isArray(basemap) ||
        Object.keys(basemap).some((key) => key !== 'type') ||
        (basemap.type ?? 'vector') !== 'vector')
    )
      throw Error('This provider requires its own vector basemap');
    return createNativeMap(host, options);
  }
  if (config.style != null && basemap != null) throw Error('Choose basemap or config.style, not both');
  const theme = options.theme ?? (['light', 'minimal'].includes(basemap?.style) ? 'light' : 'dark');
  const normalized = normalizeBasemap(basemap, { provider, theme });
  return mountBrowserMap(host, { ...options, provider, theme, basemap: normalized }, loadGL, glView);
}
