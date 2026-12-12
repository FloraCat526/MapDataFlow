// Standalone browser SDKs share globals for the page lifetime. Bind each to one authorized config.
const browserSDKs = new Map();
let browserCallbackId = 0;

function loadProviderScript(name, url, read, {callback = false, serviceHost} = {}) {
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
  const url = new URL(base);
  url.search = new URLSearchParams(parameters);
  const SDK = await loadProviderScript(provider, url, read, {callback: true, serviceHost});
  if (provider === 'baidu') SDK.apiVersion = 'gl';
  if (effect === 'heatmap') {
    if (provider === 'amap') {
      const plugin = new URL('https://webapi.amap.com/loca');
      plugin.search = new URLSearchParams({v: '2.0.0', key});
      await loadProviderScript('loca', plugin, () => globalThis.Loca);
    } else if (provider === 'baidu') {
      const plugin = new URL('https://code.bdstatic.com/npm/mapvgl@1.0.0-beta.200/dist/mapvgl.min.js');
      await loadProviderScript('mapvgl', plugin, () => globalThis.mapvgl);
    } else throw Error('Count heatmap requires the selected provider’s official extension');
  }
  return SDK;
}

// Seed the initial view from target-CRS coordinates. Mercator Y keeps tall data visible at high latitudes.
function browserCamera(host, data) {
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
  const zoom = Math.max(1, Math.min(13, Math.floor(Math.log2(scale / 256))));
  const center = [(minX + maxX) * 180, Math.atan(Math.sinh((minY + maxY) * Math.PI)) * 180 / Math.PI];
  return {center, zoom};
}

function browserReady(provider, map, initialize) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(false), 20000);
    let unsubscribe, poll;
    function finish(ok) {
      clearTimeout(timeout);
      clearInterval(poll);
      unsubscribe?.();
      if (ok) resolve();
      else reject(Error('Map initialization failed'));
    }
    const loaded = () => finish(true);
    try {
      if (provider === 'google') {
        const handle = map.addListener('idle', loaded);
        unsubscribe = () => handle.remove();
      } else if (provider === 'baidu') {
        map.addEventListener('tilesloaded', loaded);
        unsubscribe = () => map.removeEventListener('tilesloaded', loaded);
      } else {
        const event = provider === 'amap' ? 'complete' : 'idle';
        map.on(event, loaded);
        unsubscribe = () => map.off(event, loaded);
        if (provider === 'tencent') {
          poll = setInterval(() => {
            try {
              if (Number.isFinite(map.projectToContainer(map.getCenter()).x)) loaded();
            } catch { /* Projection becomes available asynchronously on some SDK versions. */ }
          }, 100);
        }
      }
      initialize?.();
    } catch { finish(false); }
  });
}

export async function createProviderMap(host, {provider, config = {}, data, theme = 'dark', effect}) {
  const {center, zoom} = browserCamera(host, data);
  const [lng, lat] = center;
  const container = document.createElement('div');
  Object.assign(container.style, {width: '100%', height: '100%'});
  let map, SDK, destroyed = false;
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    try {
      if (provider === 'google' && map) {
        SDK.event.clearInstanceListeners(map);
        map.unbindAll?.();
      } else map?.destroy?.();
    } catch { /* Vendor teardown cannot prevent DOM cleanup or leak credentials. */ }
    finally { container.remove(); }
  }
  try {
    SDK = await loadBrowserProvider(provider, config, effect);
    host.appendChild(container);
    let initialize;
    if (provider === 'amap') {
      map = new SDK.Map(container, {
        center, zoom, viewMode: '2D', showOversea: config.showOversea === true,
        mapStyle: theme === 'dark' ? 'amap://styles/darkblue' : 'amap://styles/normal',
      });
    } else if (provider === 'baidu') {
      map = new SDK.Map(container);
      initialize = () => {
        map.centerAndZoom(new SDK.Point(lng, lat), Math.max(3, zoom));
        map.enableScrollWheelZoom(true);
      };
    } else if (provider === 'google') {
      map = new SDK.Map(container, {center: {lng, lat}, zoom, streetViewControl: false,
        mapTypeControl: false, styles: theme === 'dark' ? [
          {elementType: 'geometry', stylers: [{color: '#1c2d42'}]},
          {elementType: 'labels.text.fill', stylers: [{color: '#b1c7db'}]},
          {elementType: 'labels.text.stroke', stylers: [{color: '#112033'}]},
          {featureType: 'water', elementType: 'geometry', stylers: [{color: '#081829'}]},
        ] : []});
    } else {
      map = new SDK.Map(container, {center: new SDK.LatLng(lat, lng), zoom, viewMode: '2D'});
    }
    await browserReady(provider, map, initialize);
    return {map, SDK, destroy};
  } catch {
    // Vendor errors and request URLs can contain credentials.
    destroy();
    throw Error('Map unavailable. Check the selected SDK, key, permissions, network and allowed origins.');
  }
}
