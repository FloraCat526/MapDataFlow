import {projectMapData, providerCrs, validateCoordinate} from '../basemaps/coordinates.mjs';

// Standalone browser SDKs share globals for the page lifetime. Bind each to one authorized config.
const browserSDKs = new Map();
let browserCallbackId = 0;

export function providerAsset(value) {
  const url = new URL(value, globalThis.location?.href);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw Error('SDK resources require HTTPS without embedded credentials or fragments');
  }
  return url;
}

export function loadProviderScript(name, url, read, {callback = false, serviceHost} = {}) {
  const binding = [url.href, serviceHost].join('\n');
  const previous = browserSDKs.get(name);
  if (previous) {
    if (previous.binding !== binding) throw Error('SDK configuration changed. Reload the page to reconnect.');
    return previous.promise;
  }
  if (read()) throw Error('SDK already loaded outside this page. Open the visualization in an isolated page.');
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const callbackName = `__mapDataFlowReady${++browserCallbackId}`;
    let settled = false;
    const finish = failed => {
      if (settled) return;
      const library = read();
      if (!failed && !library) return;
      settled = true;
      clearTimeout(timer);
      script.onerror = script.onload = null;
      // A late response may still invoke the callback after timing out.
      if (callback) globalThis[callbackName] = () => {};
      if (failed) {
        script.remove();
        reject(Error('SDK failed to initialize. Check the network, browser key and allowed origins.'));
      } else resolve(library);
    };
    const timer = setTimeout(() => finish(true), 25000);
    if (serviceHost) globalThis._AMapSecurityConfig = {serviceHost};
    if (callback) {
      globalThis[callbackName] = () => finish(false);
      url.searchParams.set('callback', callbackName);
    } else script.onload = () => finish(false);
    script.onerror = () => finish(true);
    script.async = true;
    script.src = url.href;
    document.head.appendChild(script);
  });
  // A timed-out script might already have initialized parts of the SDK. Do not rebind.
  browserSDKs.set(name, {binding, promise});
  return promise;
}

async function loadBrowserProvider(provider, config, effect) {
  const {key, serviceHost} = config;
  const fields = ['key', 'style', 'sdkUrl', 'region'];
  if (provider === 'amap') fields.push('serviceHost', 'showOversea');
  if (provider === 'google') fields.push('mapId');
  if (Object.keys(config).some(name => !fields.includes(name))) throw Error('Unknown provider setting');
  if (config.showOversea !== undefined && typeof config.showOversea !== 'boolean') throw Error('Invalid showOversea');
  if (config.mapId && config.style) throw Error('Use a Google map ID or inline styles');
  if (typeof key !== 'string' || !key.trim() || key.startsWith('sk.')) throw Error('A browser key is required');
  const sources = {
    amap: ['https://webapi.amap.com/maps', {v: '2.0', key}, () => globalThis.AMap],
    baidu: ['https://api.map.baidu.com/api', {v: '4.0', ak: key}, () => globalThis.BMapGL],
    google: ['https://maps.googleapis.com/maps/api/js', {v: 'quarterly', loading: 'async', key}, () => globalThis.google?.maps],
    tencent: ['https://map.qq.com/api/gljs', {v: '1.exp', key}, () => globalThis.TMap],
  };
  if (!Object.hasOwn(sources, provider)) throw Error('Unsupported browser provider');
  if (serviceHost !== undefined) {
    const proxy = new URL(serviceHost);
    if (provider !== 'amap' || proxy.protocol !== 'https:' || proxy.username || proxy.password || proxy.search || proxy.hash) {
      throw Error('Invalid proxy configuration');
    }
  }
  const [base, parameters, read] = sources[provider];
  const url = providerAsset(config.sdkUrl ?? base);
  if (provider === 'baidu') url.searchParams.delete('type');
  for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
  if (effect === 'heatmap' && !['amap', 'baidu'].includes(provider)) {
    throw Error('This provider has no count heatmap extension');
  }
  const SDK = await loadProviderScript(provider, url, read, {callback: true, serviceHost});
  if (provider === 'baidu') SDK.apiVersion = 'gl';
  if (effect === 'heatmap') {
    if (provider === 'amap') {
      const plugin = new URL('https://webapi.amap.com/loca');
      plugin.search = new URLSearchParams({v: '2.0.0', key});
      await loadProviderScript('loca', plugin, () => globalThis.Loca);
    } else {
      const plugin = new URL('https://code.bdstatic.com/npm/mapvgl@1.0.0-beta.200/dist/mapvgl.min.js');
      await loadProviderScript('mapvgl', plugin, () => globalThis.mapvgl);
    }
  }
  return SDK;
}

// Seed the initial view from target-CRS coordinates. Mercator Y keeps tall data visible at high latitudes.
function browserCamera(host, data, provider) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function visit(coords) {
    if (Array.isArray(coords[0])) {
      for (const part of coords) visit(part);
      return;
    }
    const [lng, lat] = coords;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 85.051129) {
      throw Error('Unsupported coordinates for this basemap');
    }
    const x = lng / 360;
    const y = Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  for (const feature of data.features) visit(feature.geometry.coordinates);
  if (!Number.isFinite(minX)) throw Error('No data to display');
  const width = (host.clientWidth || 800) * .76;
  const height = (host.clientHeight || 600) * .76;
  const scale = Math.min(width / (maxX - minX), height / (maxY - minY));
  // One world at zoom zero spans 512 CSS pixels in the GL renderers.
  const size = provider === 'maplibre' || provider === 'mapbox' ? 512 : 256;
  const zoom = Math.min(13, Math.floor(Math.log2(scale / size)));
  const center = [(minX + maxX) * 180, Math.atan(Math.sinh((minY + maxY) * Math.PI)) * 180 / Math.PI];
  return {center, zoom};
}

function cameraView({center = [0, 0], zoom = 3}, provider) {
  const position = validateCoordinate(center);
  if (!Number.isFinite(zoom) || Math.abs(position[1]) > 85.051129) throw Error('Invalid map camera');
  const minimum = provider === 'baidu' ? 3 : ['maplibre', 'mapbox'].includes(provider) ? 0 : 1;
  return {center: position, zoom: Math.min(20, Math.max(minimum, zoom))};
}

function cameraCenter(point) {
  if (Array.isArray(point)) return validateCoordinate(point);
  const lng = typeof point.lng === 'function' ? point.lng() : point.lng ?? point.longitude ?? point.getLng?.();
  const lat = typeof point.lat === 'function' ? point.lat() : point.lat ?? point.latitude ?? point.getLat?.();
  return validateCoordinate([lng, lat]);
}

function listen(provider, map, type, handler) {
  if (provider === 'google') {
    const handle = map.addListener(type, handler);
    return () => handle.remove();
  }
  if (provider === 'baidu') {
    map.addEventListener(type, handler);
    return () => map.removeEventListener(type, handler);
  }
  map.on(type, handler);
  return () => map.off(type, handler);
}

function waitForMap(provider, map, view) {
  const releases = [];
  let timer, poll;
  return new Promise((resolve, reject) => {
    const fail = () => reject(Error('Map initialization failed'));
    timer = setTimeout(fail, 20000);
    releases.push(listen(provider, map, view.ready, () => resolve()));
    if (view.error) releases.push(listen(provider, map, view.error, fail));
    view.start?.();
    if (view.check) {
      const check = () => {
        try { if (view.check()) resolve(); }
        catch { /* Projection may not be ready yet. */ }
      };
      poll = setInterval(check, 100);
      check();
    }
  }).finally(() => {
    clearTimeout(timer);
    clearInterval(poll);
    for (const release of releases) release();
  });
}

// Both GL and native maps use a single source-to-display projection and lifecycle.
// A camera and project() always use coordinates in the returned dataCrs.
export async function mountBrowserMap(host, {
  provider, config = {}, data, camera, region = config.region, theme = 'dark', effect,
}, loadSDK, createView) {
  if (!host?.appendChild || !['light', 'dark'].includes(theme)) throw Error('Invalid map host or theme');
  if (config.region != null && region !== config.region) throw Error('Conflicting map regions');
  const projected = data == null ? undefined : projectMapData(data, {provider, region});
  const dataCrs = projected?.metadata.dataCrs ?? providerCrs(provider, region);
  const initial = cameraView(camera ?? (projected ? browserCamera(host, projected, provider) : {}), provider);
  const container = document.createElement('div');
  Object.assign(container.style, {width: '100%', height: '100%'});
  const cleanups = [], listeners = new Set();
  let map, SDK, view, destroyed = false;
  const checkLive = () => { if (destroyed) throw Error('Map has been destroyed'); };
  const notify = () => { if (!destroyed) for (const fn of listeners) fn(); };
  function resize() {
    if (destroyed) return;
    if (provider === 'google') SDK.event?.trigger?.(map, 'resize');
    else map.resize?.();
    notify();
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    listeners.clear();
    for (const release of cleanups.reverse()) {
      try { release(); } catch { /* Keep independent teardown steps isolated. */ }
    }
    try {
      if (provider === 'google' && map) {
        SDK.event?.clearInstanceListeners?.(map);
        map.unbindAll?.();
      } else if (map?.destroy) map.destroy();
      else map?.remove?.();
    } catch { /* Vendor errors can include credential-bearing request URLs. */ }
    finally { container.remove(); }
  }
  try {
    SDK = await loadSDK(provider, config, effect);
    host.appendChild(container);
    view = createView({provider, config, theme, SDK, container, initial, notify, cleanups});
    map = view.map;
    await waitForMap(provider, map, view);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(resize);
      cleanups.push(() => observer.disconnect());
      observer.observe(container);
    }
    let watching = false;
    return {
      map, SDK, projected, dataCrs, resize, destroy,
      getView() {
        checkLive();
        return {center: cameraCenter(map.getCenter()), zoom: map.getZoom()};
      },
      setView(camera) {
        checkLive();
        view.move(cameraView(camera, provider));
      },
      project(coordinates) {
        checkLive();
        const pixel = view.project(validateCoordinate(coordinates));
        const x = pixel?.x ?? pixel?.getX?.(), y = pixel?.y ?? pixel?.getY?.();
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Map projection unavailable');
        return {x, y};
      },
      onChange(fn) {
        checkLive();
        if (typeof fn !== 'function') throw Error('Expected a map change listener');
        if (!watching) {
          for (const event of view.events) cleanups.push(listen(provider, map, event, notify));
          watching = true;
        }
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
  } catch {
    destroy();
    throw Error('Map unavailable. Check the selected SDK, key, permissions, network and allowed origins.');
  }
}

function nativeView({provider, config, theme, SDK, container, initial, notify, cleanups}) {
  const {center, zoom} = initial;
  const [lng, lat] = center;
  if (provider === 'amap') {
    const map = new SDK.Map(container, {
      center, zoom, viewMode: '2D', pitch: 0, rotation: 0, rotateEnable: false, pitchEnable: false,
      showOversea: config.showOversea === true,
      mapStyle: config.style ?? (theme === 'dark' ? 'amap://styles/darkblue' : 'amap://styles/normal'),
    });
    return {
      map, ready: 'complete', events: ['mapmove', 'zoomchange', 'resize', 'moveend', 'zoomend'],
      move: next => map.setZoomAndCenter(next.zoom, next.center),
      project: point => map.lngLatToContainer(new SDK.LngLat(...point)),
    };
  }
  if (provider === 'baidu') {
    const map = new SDK.Map(container, {enableRotate: false, enableTilt: false, minZoom: 3, maxZoom: 20});
    const move = next => map.centerAndZoom(new SDK.Point(...next.center), next.zoom);
    return {
      map, ready: 'tilesloaded', events: ['moving', 'zooming', 'moveend', 'zoomend', 'resize'], move,
      project: point => map.pointToPixel(new SDK.Point(...point)),
      start() {
        move(initial);
        map.setHeading?.(0);
        map.setTilt?.(0);
        map.disableRotate?.();
        map.disableTilt?.();
        map.enableScrollWheelZoom(true);
        if (config.style) {
          const style = typeof config.style === 'string' ? {styleId: config.style} : config.style;
          (map.setMapStyle ?? map.setMapStyleV2).call(map, style);
        }
      },
    };
  }
  if (provider === 'google') {
    const style = config.mapId ? {mapId: config.mapId} : {styles: config.style ?? (theme === 'dark' ? [
      {elementType: 'geometry', stylers: [{color: '#1c2d42'}]},
      {elementType: 'labels.text.fill', stylers: [{color: '#b1c7db'}]},
      {elementType: 'labels.text.stroke', stylers: [{color: '#112033'}]},
      {featureType: 'water', elementType: 'geometry', stylers: [{color: '#081829'}]},
    ] : [])};
    const map = new SDK.Map(container, {center: {lng, lat}, zoom, ...style, tilt: 0, heading: 0,
      headingInteractionEnabled: false, tiltInteractionEnabled: false, rotateControl: false,
      streetViewControl: false, mapTypeControl: false, fullscreenControl: false});
    let projection;
    return {
      map, ready: 'idle', events: ['bounds_changed', 'zoom_changed', 'idle'],
      start() {
        if (!SDK.OverlayView) return;
        const overlay = new SDK.OverlayView();
        overlay.onAdd = () => {};
        overlay.onRemove = () => { projection = null; };
        overlay.draw = () => { projection = overlay.getProjection(); notify(); };
        cleanups.push(() => overlay.setMap(null));
        overlay.setMap(map);
      },
      project: ([x, y]) => projection?.fromLatLngToContainerPixel(new SDK.LatLng(y, x)),
      move(next) {
        map.setCenter({lng: next.center[0], lat: next.center[1]});
        map.setZoom(next.zoom);
        map.setHeading?.(0);
        map.setTilt?.(0);
      },
    };
  }
  const map = new SDK.Map(container, {
    center: new SDK.LatLng(lat, lng), zoom, viewMode: '2D', pitch: 0, rotation: 0,
    ...(config.style ? {mapStyleId: config.style} : {}),
  });
  return {
    map, ready: 'idle', events: ['center_changed', 'zoom', 'bounds_changed', 'resize', 'idle'],
    start() { map.setRotatable?.(false); map.setPitchable?.(false); },
    check: () => Number.isFinite(map.projectToContainer(map.getCenter()).x),
    project: ([x, y]) => map.projectToContainer(new SDK.LatLng(y, x)),
    move(next) {
      map.setCenter(new SDK.LatLng(next.center[1], next.center[0]));
      map.setZoom(next.zoom);
      map.setPitch?.(0);
      map.setRotation?.(0);
    },
  };
}

export function createNativeMap(host, options) {
  return mountBrowserMap(host, options, loadBrowserProvider, nativeView);
}
