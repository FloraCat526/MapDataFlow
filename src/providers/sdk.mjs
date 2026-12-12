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

export function loadProviderScript(name, url, read, { callback = false, serviceHost } = {}) {
  const binding = [url.href, serviceHost].join('\n');
  const previous = browserSDKs.get(name);
  if (previous) {
    if (previous.binding !== binding) throw Error('SDK configuration changed. Reload the page to reconnect.');
    return previous.promise;
  }
  if (read())
    throw Error('SDK already loaded outside this page. Open the visualization in an isolated page.');
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const callbackName = `__mapDataFlowReady${++browserCallbackId}`;
    let settled = false;
    const finish = (failed) => {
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
    if (serviceHost) globalThis._AMapSecurityConfig = { serviceHost };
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
  browserSDKs.set(name, { binding, promise });
  return promise;
}

export async function loadBrowserProvider(provider, config, effect) {
  const { key, serviceHost } = config;
  const fields = ['key', 'style', 'sdkUrl', 'region'];
  if (provider === 'amap') fields.push('serviceHost', 'showOversea');
  if (provider === 'google') fields.push('mapId');
  if (Object.keys(config).some((name) => !fields.includes(name))) throw Error('Unknown provider setting');
  if (config.showOversea !== undefined && typeof config.showOversea !== 'boolean')
    throw Error('Invalid showOversea');
  if (config.mapId && config.style) throw Error('Use a Google map ID or inline styles');
  if (typeof key !== 'string' || !key.trim() || key.startsWith('sk.'))
    throw Error('A browser key is required');
  const sources = {
    amap: ['https://webapi.amap.com/maps', { v: '2.0', key }, () => globalThis.AMap],
    baidu: ['https://api.map.baidu.com/api', { v: '4.0', ak: key }, () => globalThis.BMapGL],
    google: [
      'https://maps.googleapis.com/maps/api/js',
      { v: 'quarterly', loading: 'async', key },
      () => globalThis.google?.maps,
    ],
    tencent: ['https://map.qq.com/api/gljs', { v: '1.exp', key }, () => globalThis.TMap],
  };
  if (!Object.hasOwn(sources, provider)) throw Error('Unsupported browser provider');
  if (serviceHost !== undefined) {
    const proxy = new URL(serviceHost);
    if (
      provider !== 'amap' ||
      proxy.protocol !== 'https:' ||
      proxy.username ||
      proxy.password ||
      proxy.search ||
      proxy.hash
    ) {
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
  const SDK = await loadProviderScript(provider, url, read, { callback: true, serviceHost });
  if (provider === 'baidu') SDK.apiVersion = 'gl';
  if (effect === 'heatmap') {
    if (provider === 'amap') {
      const plugin = new URL('https://webapi.amap.com/loca');
      plugin.search = new URLSearchParams({ v: '2.0.0', key });
      await loadProviderScript('loca', plugin, () => globalThis.Loca);
    } else {
      const plugin = new URL('https://code.bdstatic.com/npm/mapvgl@1.0.0-beta.200/dist/mapvgl.min.js');
      await loadProviderScript('mapvgl', plugin, () => globalThis.mapvgl);
    }
  }
  return SDK;
}
