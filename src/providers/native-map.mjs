import { loadBrowserProvider } from './sdk.mjs';
import { mountBrowserMap } from './map-view.mjs';

function nativeView({ provider, config, theme, SDK, container, initial, notify, cleanups }) {
  const { center, zoom } = initial;
  const [lng, lat] = center;
  if (provider === 'amap') {
    const map = new SDK.Map(container, {
      center,
      zoom,
      viewMode: '2D',
      pitch: 0,
      rotation: 0,
      rotateEnable: false,
      pitchEnable: false,
      showOversea: config.showOversea === true,
      mapStyle: config.style ?? (theme === 'dark' ? 'amap://styles/darkblue' : 'amap://styles/normal'),
    });
    return {
      map,
      ready: 'complete',
      events: ['mapmove', 'zoomchange', 'resize', 'moveend', 'zoomend'],
      move: (next) => map.setZoomAndCenter(next.zoom, next.center),
      project: (point) => map.lngLatToContainer(new SDK.LngLat(...point)),
    };
  }
  if (provider === 'baidu') {
    const map = new SDK.Map(container, { enableRotate: false, enableTilt: false, minZoom: 3, maxZoom: 20 });
    const move = (next) => map.centerAndZoom(new SDK.Point(...next.center), next.zoom);
    return {
      map,
      ready: 'tilesloaded',
      events: ['moving', 'zooming', 'moveend', 'zoomend', 'resize'],
      move,
      project: (point) => map.pointToPixel(new SDK.Point(...point)),
      start() {
        move(initial);
        map.setHeading?.(0);
        map.setTilt?.(0);
        map.disableRotate?.();
        map.disableTilt?.();
        map.enableScrollWheelZoom(true);
        if (config.style) {
          const style = typeof config.style === 'string' ? { styleId: config.style } : config.style;
          (map.setMapStyle ?? map.setMapStyleV2).call(map, style);
        }
      },
    };
  }
  if (provider === 'google') {
    const style = config.mapId
      ? { mapId: config.mapId }
      : {
          styles:
            config.style ??
            (theme === 'dark'
              ? [
                  { elementType: 'geometry', stylers: [{ color: '#1c2d42' }] },
                  { elementType: 'labels.text.fill', stylers: [{ color: '#b1c7db' }] },
                  { elementType: 'labels.text.stroke', stylers: [{ color: '#112033' }] },
                  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#081829' }] },
                ]
              : []),
        };
    const map = new SDK.Map(container, {
      center: { lng, lat },
      zoom,
      ...style,
      tilt: 0,
      heading: 0,
      headingInteractionEnabled: false,
      tiltInteractionEnabled: false,
      rotateControl: false,
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
    });
    let projection;
    return {
      map,
      ready: 'idle',
      events: ['bounds_changed', 'zoom_changed', 'idle'],
      start() {
        if (!SDK.OverlayView) return;
        const overlay = new SDK.OverlayView();
        overlay.onAdd = () => {};
        overlay.onRemove = () => {
          projection = null;
        };
        overlay.draw = () => {
          projection = overlay.getProjection();
          notify();
        };
        cleanups.push(() => overlay.setMap(null));
        overlay.setMap(map);
      },
      project: ([x, y]) => projection?.fromLatLngToContainerPixel(new SDK.LatLng(y, x)),
      move(next) {
        map.setCenter({ lng: next.center[0], lat: next.center[1] });
        map.setZoom(next.zoom);
        map.setHeading?.(0);
        map.setTilt?.(0);
      },
    };
  }
  const map = new SDK.Map(container, {
    center: new SDK.LatLng(lat, lng),
    zoom,
    viewMode: '2D',
    pitch: 0,
    rotation: 0,
    ...(config.style ? { mapStyleId: config.style } : {}),
  });
  return {
    map,
    ready: 'idle',
    events: ['center_changed', 'zoom', 'bounds_changed', 'resize', 'idle'],
    start() {
      map.setRotatable?.(false);
      map.setPitchable?.(false);
    },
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
