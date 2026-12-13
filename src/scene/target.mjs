import { bindBasemapResources } from '../shared/map-styles.mjs';
import { applyBasemap, createMapStyle, normalizeBasemap } from '../shared/basemap.mjs';
import { waitForSceneMapFrame } from '../shared/map-frame.mjs';
import { normalizeCamera, sceneNumber, sceneProviders, sceneResourceUrl } from './plan.mjs';

/** Keep the last complete terrain frame visible while the native SDK draws
 * incomplete tiles. Copy GPU output once per hold, not through a data URL.
 * Nested holds let a finite camera preflight use the same map and tile cache.
 */
export function createSceneFrameGuard(map) {
  const canvas = map.getCanvas?.(),
    host = map.getCanvasContainer?.();
  if (!canvas || !host || typeof document === 'undefined') return null;
  const cover = document.createElement('canvas'),
    context = cover.getContext('2d');
  if (!context) return null;
  cover.setAttribute('aria-hidden', 'true');
  cover.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;display:none';
  host.append(cover);
  let depth = 0,
    visible = false,
    destroyed = false;
  const show = () => {
    if (visible) return;
    cover.width = canvas.width;
    cover.height = canvas.height;
    context.drawImage(canvas, 0, 0);
    cover.style.display = 'block';
    visible = true;
    host.dataset.sceneFrameHeld = 'true';
  };
  const hide = () => {
    cover.style.display = 'none';
    visible = false;
    delete host.dataset.sceneFrameHeld;
  };
  return {
    hold() {
      if (destroyed) return () => {};
      if (!depth) show();
      depth++;
      let released = false;
      return (present = true) => {
        if (released || destroyed) return;
        released = true;
        depth--;
        // A failed seek must not reveal an incomplete native map. The next
        // successful seek releases the retained frame, or destroy removes it.
        if (!depth && present) hide();
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      depth = 0;
      delete host.dataset.sceneFrameHeld;
      cover.remove();
    },
  };
}

const sdkLoads = new Map();
const sdkUrls = {
  maplibre: [
    'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.js',
    'https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.css',
    'maplibregl',
  ],
  mapbox: [
    'https://api.mapbox.com/mapbox-gl-js/v3.32.0/mapbox-gl.js',
    'https://api.mapbox.com/mapbox-gl-js/v3.32.0/mapbox-gl.css',
    'mapboxgl',
  ],
  maptiler: [
    'https://cdn.maptiler.com/maptiler-sdk-js/v4.2.0/maptiler-sdk.umd.min.js',
    'https://cdn.maptiler.com/maptiler-sdk-js/v4.2.0/maptiler-sdk.css',
    'maptilersdk',
  ],
  cesium: [
    'https://cesium.com/downloads/cesiumjs/releases/1.145/Build/Cesium/Cesium.js',
    'https://cesium.com/downloads/cesiumjs/releases/1.145/Build/Cesium/Widgets/widgets.css',
    'Cesium',
  ],
};
async function loadSdk(provider, libraries) {
  const [url, css, key] = sdkUrls[provider];
  if (!document.querySelector(`link[data-geo-sdk="${provider}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = css;
    link.dataset.geoSdk = provider;
    document.head.append(link);
  }
  if (libraries[key] ?? globalThis[key]) return libraries[key] ?? globalThis[key];
  if (!sdkLoads.has(provider))
    sdkLoads.set(
      provider,
      new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = () =>
          globalThis[key]
            ? resolve(globalThis[key])
            : reject(new Error(`${provider} SDK did not initialize`));
        script.onerror = () => reject(new Error(`${provider} SDK could not load`));
        document.head.append(script);
      }).catch((error) => {
        sdkLoads.delete(provider);
        throw error;
      })
    );
  return sdkLoads.get(provider);
}

const svgNS = 'http://www.w3.org/2000/svg';
function createStaticTarget(container, config) {
  const imageUrl = sceneResourceUrl(config.imageUrl, 'static.imageUrl'),
    bounds = config.geoBounds;
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 4 ||
    !bounds.every(Number.isFinite) ||
    bounds[0] >= bounds[2] ||
    bounds[1] >= bounds[3] ||
    bounds[0] < -180 ||
    bounds[2] > 180 ||
    bounds[1] < -90 ||
    bounds[3] > 90
  )
    throw new Error('Static map requires geoBounds [west,south,east,north] without antimeridian crossing');
  if (config.baseZoom !== undefined) sceneNumber(config.baseZoom, 'static.baseZoom', 0, 22);
  const projection = config.projection ?? 'mercator';
  if (!['mercator', 'equirectangular'].includes(projection))
    throw new Error('Static projection must be mercator or equirectangular');
  if (projection === 'mercator' && (bounds[1] < -85.051129 || bounds[3] > 85.051129))
    throw new Error('Mercator image bounds must lie within ±85.051129 degrees');
  const root = document.createElement('div');
  root.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#091322';
  const stage = document.createElement('div');
  stage.style.cssText = 'position:absolute;inset:0;transform-origin:50% 50%';
  const image = document.createElement('img');
  image.alt = '';
  image.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill';
  const ready = new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('Static map image failed to load'));
  });
  image.src = imageUrl;
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 1000');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible';
  stage.append(image, svg);
  root.append(stage);
  container.append(root);
  if (config.attribution) {
    const note = document.createElement('div');
    note.textContent = config.attribution;
    note.style.cssText =
      'position:absolute;bottom:4px;right:6px;color:#fff;background:#142034bb;padding:3px 6px;font:10px sans-serif;z-index:2';
    root.append(note);
  }
  return {
    __geoSceneTarget: true,
    provider: 'static',
    container,
    config: { ...config, projection, geoBounds: [...bounds] },
    root,
    stage,
    svg,
    ready,
    destroy() {
      root.remove();
    },
  };
}

/** Create only the selected SDK. Credentials are separate from narrative data. */
export async function createSceneTarget(
  container,
  {
    provider: requested,
    config = {},
    basemap,
    theme = 'dark',
    interactive,
    initialCamera,
    libraries = {},
    createMap = (sdk, options) => new sdk.Map(options),
  } = {}
) {
  if (requested !== undefined && config.provider !== undefined && requested !== config.provider) {
    throw new Error('Scene configuration conflicts with the requested provider');
  }
  const provider = requested ?? config.provider ?? 'maplibre';
  if (!sceneProviders.has(provider)) throw new Error('Unknown scene provider');
  const fields = sceneProviders.get(provider);
  if (Object.keys(config).some((key) => key !== 'provider' && !fields.includes(key))) {
    throw new Error(
      'Unsupported scene settings for this provider. Select the provider explicitly and use its documented fields.'
    );
  }
  if (interactive != null && typeof interactive !== 'boolean') throw new Error('interactive must be boolean');
  if (config.interactive != null && typeof config.interactive !== 'boolean')
    throw new Error('config.interactive must be boolean');
  if (
    config.timeout != null &&
    (!Number.isFinite(config.timeout) || config.timeout < 1000 || config.timeout > 300000)
  )
    throw new Error('config.timeout must be milliseconds between 1000 and 300000');
  if (initialCamera != null && !['maplibre', 'mapbox', 'maptiler'].includes(provider))
    throw new Error('initialCamera is only used by GL scene targets');
  const firstCamera =
    initialCamera == null
      ? { center: [0, 0], zoom: 2 }
      : normalizeCamera(initialCamera, 'initialCamera', provider);
  const element = typeof container === 'string' ? document.getElementById(container) : container;
  if (!element) throw new Error('Scene container was not found');
  if (provider === 'static') {
    const target = createStaticTarget(element, config);
    try {
      await target.ready;
      return target;
    } catch (error) {
      target.destroy();
      throw error;
    }
  }
  if (provider === 'mapbox' && (typeof config.token !== 'string' || !config.token.startsWith('pk.'))) {
    throw new Error('Mapbox requires an authorized public browser token');
  }
  if (provider === 'maptiler' && !config.apiKey) throw new Error('MapTiler requires an authorized apiKey');
  const sdk = await loadSdk(provider, libraries);
  if (provider === 'cesium') {
    if (config.ionToken) sdk.Ion.defaultAccessToken = config.ionToken;
    const viewer = new sdk.Viewer(element, {
      baseLayer: false,
      terrainProvider: new sdk.EllipsoidTerrainProvider(),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      shouldAnimate: false,
      requestRenderMode: true,
    });
    viewer.scene.screenSpaceCameraController.enableInputs = interactive ?? config.interactive ?? true;
    try {
      if (config.imagery)
        viewer.imageryLayers.addImageryProvider(
          new sdk.UrlTemplateImageryProvider({
            url: sceneResourceUrl(config.imagery.url, 'imagery.url'),
            credit: config.imagery.attribution ?? '',
          })
        );
      if (config.terrain?.world) {
        if (!config.ionToken) throw new Error('Cesium world terrain requires an authorized ionToken');
        viewer.terrainProvider = await sdk.createWorldTerrainAsync();
      } else if (config.terrain?.url)
        viewer.terrainProvider = await sdk.CesiumTerrainProvider.fromUrl(
          sceneResourceUrl(config.terrain.url, 'terrain.url'),
          { credit: config.terrain.attribution ?? '' }
        );
      const tilesets = [];
      if (config.tiles3d?.url) {
        const tileset = await sdk.Cesium3DTileset.fromUrl(
          sceneResourceUrl(config.tiles3d.url, 'tiles3d.url')
        );
        viewer.scene.primitives.add(tileset);
        tilesets.push(tileset);
      }
      viewer.scene.globe.enableLighting = false;
      viewer.clock.shouldAnimate = false;
      return {
        __geoSceneTarget: true,
        provider,
        viewer,
        sdk,
        tilesets,
        container: element,
        config,
        ready: Promise.resolve(),
        destroy() {
          if (!viewer.isDestroyed()) viewer.destroy();
        },
      };
    } catch (error) {
      viewer.destroy();
      throw error;
    }
  }
  const defaultStyle =
    provider === 'maptiler'
      ? `https://api.maptiler.com/maps/${theme === 'light' ? 'dataviz' : 'dataviz-dark'}/style.json?key=${encodeURIComponent(config.apiKey)}`
      : undefined;
  const basemapInput = {
    ...(basemap ?? config.basemap ?? {}),
    ...(config.style ? { styleUrl: config.style } : {}),
  };
  if (provider === 'maptiler' && !basemapInput.styleUrl) basemapInput.styleUrl = defaultStyle;
  const normalizedBasemap = normalizeBasemap(basemapInput, { provider, theme });
  if (provider === 'maptiler') sdk.config.apiKey = config.apiKey;
  const map = createMap(sdk, {
    container: element,
    style: createMapStyle(normalizedBasemap, { provider, theme }),
    ...firstCamera,
    interactive: interactive ?? config.interactive ?? true,
    fadeDuration: 0,
    attributionControl: normalizedBasemap.style === 'satellite' ? true : { compact: true },
    ...(provider === 'mapbox'
      ? { accessToken: config.token, preserveDrawingBuffer: true }
      : { canvasContextAttributes: { preserveDrawingBuffer: true } }),
  });
  bindBasemapResources(map, provider, normalizedBasemap, sdk);
  const controller = applyBasemap(map, basemapInput, {
    provider,
    theme,
    id: 'geo-scene-basemap',
    timeoutMs: config.timeout ?? 30000,
  });
  try {
    await controller.ready;
    await waitForSceneMapFrame(map, () => {}, config.timeout ?? 30000, { stage: 'initial basemap' });
  } catch (error) {
    controller.destroy();
    map.remove();
    throw error;
  }
  const frameGuard =
    normalizedBasemap.terrain && (interactive ?? config.interactive ?? true)
      ? createSceneFrameGuard(map)
      : null;
  return {
    __geoSceneTarget: true,
    provider,
    map,
    sdk,
    container: element,
    basemapController: controller,
    frameGuard,
    config,
    ready: Promise.resolve(),
    destroy() {
      frameGuard?.destroy();
      controller.destroy();
      map.remove();
    },
  };
}
