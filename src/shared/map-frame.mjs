/** A frame must be drawn after its mutation, with sources/tiles ready.
 * idle is sufficient when emitted; render plus loaded checks also covers GL
 * engines whose own crossfade loop keeps emitting render without reaching idle.
 */
export function waitForSceneMapFrame(
  map,
  mutate = () => {},
  timeout = 30000,
  { stage = 'map frame', sources } = {}
) {
  return new Promise((resolve, reject) => {
    let timer,
      mutated = false,
      renderEvents = 0,
      idleEvents = 0,
      terrainSettled = false,
      terrainRefreshRender = -1;
    const invoke = (name, ...args) => {
      try {
        return typeof map[name] === 'function' ? map[name](...args) : null;
      } catch {
        return false;
      }
    };
    const readiness = () => {
      const sourceIds = [...new Set([...(sources ?? []), ...Object.keys(invoke('getStyle')?.sources ?? {})])];
      return {
        stage,
        renderEvents,
        idleEvents,
        terrainSettled,
        styleLoaded: invoke('isStyleLoaded'),
        mapLoaded: invoke('loaded'),
        tilesLoaded: invoke('areTilesLoaded'),
        // MapLibre exposes loaded() before final symbol placement in its render
        // callback. If that internal flag is available, wait for placement too.
        placementReady: typeof map._placementDirty === 'boolean' ? !map._placementDirty : null,
        moving: invoke('isMoving'),
        zoom: invoke('getZoom'),
        sourceReady: Object.fromEntries(sourceIds.map((id) => [id, invoke('isSourceLoaded', id)])),
      };
    };
    const cleanup = () => {
      clearTimeout(timer);
      map.off('idle', idle);
      map.off('render', render);
      map.off('error', error);
      map.off('remove', removed);
    };
    const finish = () => {
      cleanup();
      resolve();
    };
    const ready = (state, fromIdle) => {
      if (
        state.styleLoaded === false ||
        state.mapLoaded === false ||
        state.tilesLoaded === false ||
        state.placementReady === false ||
        Object.values(state.sourceReady).some((value) => value === false)
      )
        return false;
      // Unsupported loaded APIs may use the SDK's idle event, never the render
      // shortcut. Real GL SDKs supply all three readiness APIs.
      return (
        fromIdle ||
        (state.styleLoaded === true &&
          state.mapLoaded === true &&
          state.tilesLoaded === true &&
          Object.values(state.sourceReady).every((value) => value === true))
      );
    };
    const present = (fromIdle) => {
      if (!mutated || !ready(readiness(), fromIdle)) return;
      // A new DEM may adjust the camera elevation after the SDK has planned
      // raster coverage. Refresh that coverage once using the now-loaded native
      // elevation, then wait for its tiles/render too. Never change scene poses.
      const elevation = invoke('getCameraTargetElevation'),
        center = invoke('getCenter');
      if (
        !terrainSettled &&
        invoke('getTerrain') &&
        Number.isFinite(elevation) &&
        center &&
        ['jumpTo', 'getZoom', 'getPitch', 'getBearing'].every((name) => typeof map[name] === 'function')
      ) {
        terrainSettled = true;
        terrainRefreshRender = renderEvents;
        try {
          map.jumpTo({
            center: [center.lng, center.lat],
            zoom: map.getZoom(),
            pitch: map.getPitch(),
            bearing: map.getBearing(),
            elevation,
          });
          map.triggerRepaint();
        } catch (err) {
          cleanup();
          reject(err);
        }
        return;
      }
      if (terrainSettled && renderEvents <= terrainRefreshRender) return;
      finish();
    };
    const idle = () => {
      idleEvents++;
      present(true);
    };
    const render = () => {
      renderEvents++;
      present(false);
    };
    const error = (e) => {
      cleanup();
      reject(e.error ?? new Error('Map resource failed to load'));
    };
    const removed = () => {
      cleanup();
      reject(new Error('Map was removed during scene rendering'));
    };
    map.on('idle', idle);
    map.on('render', render);
    map.on('error', error);
    map.on('remove', removed);
    timer = setTimeout(() => {
      const state = readiness();
      cleanup();
      reject(
        new Error(`Map frame timed out while waiting for tiles, fonts or GeoJSON (${JSON.stringify(state)})`)
      );
    }, timeout);
    try {
      mutate();
      mutated = true;
      map.triggerRepaint();
    } catch (e) {
      cleanup();
      reject(e);
    }
  });
}
