import { projectMapData, providerCrs, validateCoordinate } from './coordinates.mjs';

// Seed the initial view from target-CRS coordinates. Mercator Y keeps tall data visible at high latitudes.
function browserCamera(host, data, provider) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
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
    const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  for (const feature of data.features) visit(feature.geometry.coordinates);
  if (!Number.isFinite(minX)) throw Error('No data to display');
  const width = (host.clientWidth || 800) * 0.76;
  const height = (host.clientHeight || 600) * 0.76;
  const scale = Math.min(width / (maxX - minX), height / (maxY - minY));
  // One world at zoom zero spans 512 CSS pixels in the GL renderers.
  const size = provider === 'maplibre' || provider === 'mapbox' ? 512 : 256;
  const zoom = Math.min(13, Math.floor(Math.log2(scale / size)));
  const center = [(minX + maxX) * 180, (Math.atan(Math.sinh((minY + maxY) * Math.PI)) * 180) / Math.PI];
  return { center, zoom };
}

function cameraView({ center = [0, 0], zoom = 3 }, provider) {
  const position = validateCoordinate(center);
  if (!Number.isFinite(zoom) || Math.abs(position[1]) > 85.051129) throw Error('Invalid map camera');
  const minimum = provider === 'baidu' ? 3 : ['maplibre', 'mapbox'].includes(provider) ? 0 : 1;
  return { center: position, zoom: Math.min(20, Math.max(minimum, zoom)) };
}

function cameraCenter(point) {
  if (Array.isArray(point)) return validateCoordinate(point);
  const lng =
    typeof point.lng === 'function' ? point.lng() : (point.lng ?? point.longitude ?? point.getLng?.());
  const lat =
    typeof point.lat === 'function' ? point.lat() : (point.lat ?? point.latitude ?? point.getLat?.());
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
        try {
          if (view.check()) resolve();
        } catch {
          /* Projection may not be ready yet. */
        }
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
export async function mountBrowserMap(
  host,
  { provider, config = {}, data, camera, basemap, region = config.region, theme = 'dark', effect },
  loadSDK,
  createView
) {
  if (!host?.appendChild || !['light', 'dark'].includes(theme)) throw Error('Invalid map host or theme');
  if (config.region != null && region !== config.region) throw Error('Conflicting map regions');
  const projected = data == null ? undefined : projectMapData(data, { provider, region });
  const dataCrs = projected?.metadata.dataCrs ?? providerCrs(provider, region);
  const initial = cameraView(camera ?? (projected ? browserCamera(host, projected, provider) : {}), provider);
  const container = document.createElement('div');
  Object.assign(container.style, { width: '100%', height: '100%' });
  const cleanups = [],
    listeners = new Set();
  let map,
    SDK,
    view,
    destroyed = false;
  const checkLive = () => {
    if (destroyed) throw Error('Map has been destroyed');
  };
  const notify = () => {
    if (!destroyed) for (const fn of listeners) fn();
  };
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
      try {
        release();
      } catch {
        /* Keep independent teardown steps isolated. */
      }
    }
    try {
      if (provider === 'google' && map) {
        SDK.event?.clearInstanceListeners?.(map);
        map.unbindAll?.();
      } else if (map?.destroy) map.destroy();
      else map?.remove?.();
    } catch {
      /* Vendor errors can include credential-bearing request URLs. */
    } finally {
      container.remove();
    }
  }
  try {
    SDK = await loadSDK(provider, config, effect);
    host.appendChild(container);
    view = createView({ provider, config, theme, SDK, container, initial, notify, cleanups, basemap });
    map = view.map;
    await waitForMap(provider, map, view);
    await view.afterLoad?.();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(resize);
      cleanups.push(() => observer.disconnect());
      observer.observe(container);
    }
    let watching = false;
    return {
      map,
      SDK,
      projected,
      dataCrs,
      resize,
      destroy,
      ...(view.setDots && {
        setDots(options) {
          checkLive();
          return view.setDots(options);
        },
      }),
      getView() {
        checkLive();
        return { center: cameraCenter(map.getCenter()), zoom: map.getZoom() };
      },
      setView(camera) {
        checkLive();
        view.move(cameraView(camera, provider));
      },
      project(coordinates) {
        checkLive();
        const pixel = view.project(validateCoordinate(coordinates));
        const x = pixel?.x ?? pixel?.getX?.(),
          y = pixel?.y ?? pixel?.getY?.();
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Map projection unavailable');
        return { x, y };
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
