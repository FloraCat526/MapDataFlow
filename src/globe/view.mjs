import { checkGlobeProvider } from './data.mjs';
import { createSurface, surfaceOptions } from './surface.mjs';
import { createViz } from './components.mjs';
import { globeRuntime } from './runtime.mjs';
import { finishGlobeRise } from './motion.mjs';

export function createGlobe(
  host,
  {
    provider,
    GlobeCtor = globalThis.Globe,
    three = globalThis.THREE,
    h3 = globalThis.h3,
    style = 'dots',
    surface = {},
    texture,
    center = { lat: 16, lng: 12, altitude: 2.1 },
    autoRotate = true,
    rotationSpeed = 0.16,
    motion = true,
    pixelRatio = 1.75,
  } = {}
) {
  checkGlobeProvider(provider);
  if (!host || typeof GlobeCtor !== 'function') throw Error('Globe.GL is unavailable');
  if (!three?.CanvasTexture) throw Error('Provide the Three.js module via { three }');
  surfaceOptions(style, surface);
  if (
    !center ||
    ![center.lat, center.lng, center.altitude].every(Number.isFinite) ||
    Math.abs(center.lat) > 90 ||
    Math.abs(center.lng) > 180 ||
    center.altitude <= 0
  )
    throw Error('Invalid globe camera');
  if (
    typeof autoRotate !== 'boolean' ||
    typeof motion !== 'boolean' ||
    !Number.isFinite(rotationSpeed) ||
    !Number.isFinite(pixelRatio) ||
    pixelRatio <= 0 ||
    pixelRatio > 4
  )
    throw Error('Invalid globe motion or pixel ratio');
  const globe = new GlobeCtor(host, {
    animateIn: motion,
    waitForGlobeReady: true,
    rendererConfig: { alpha: true, antialias: true },
  });
  const container = host.firstElementChild;
  const runtime = globeRuntime(globe);
  Object.assign(runtime, { three, h3, autoRotate, hosted: true, paused: !motion, staticMotion: !motion });
  const base = createSurface(globe, three),
    controls = globe.controls();
  globe.renderer().setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, pixelRatio));
  globe.pointOfView(center, 0);
  controls.autoRotateSpeed = rotationSpeed;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  runtime.motion();
  const lookup = (id) => {
    const found = runtime.layers.get(id);
    if (!found) throw Error('Unknown globe layer: ' + id);
    return found;
  };
  const setStyle = (preset, settings = {}, url) => {
    if (runtime.disposed) throw Error('Globe has been destroyed');
    globe.surfaceReady = base.set(preset, settings, url).then((applied) => {
      if (applied) runtime.surfaceLoaded = true;
      return applied;
    });
    return globe.surfaceReady;
  };
  const setMotion = (enabled, finish = false) => {
    if (enabled) runtime.staticMotion = false;
    else if (finish) runtime.staticMotion = true;
    const paused = !enabled;
    if (runtime.paused !== paused) {
      for (const layer of runtime.layers.values()) layer.timeline.last = null;
    }
    runtime.paused = paused;
    for (const layer of runtime.layers.values()) {
      layer.paused = paused || !layer.motion || layer.localPaused;
      if (finish) finishGlobeRise(layer);
    }
    runtime.motion();
    return globe;
  };
  Object.assign(globe, {
    setStyle,
    getStyle: () => base.style,
    addLayer: (spec) => createViz(globe, spec),
    getLayer: (id) => runtime.layers.get(id),
    getLayers: () => [...runtime.layers.values()],
    setData: (id, data) => lookup(id).setData(data),
    setLayerStyle: (id, patch) => lookup(id).setStyle(patch),
    setLayerVisibility: (id, visible) => lookup(id).setVisible(visible),
    removeLayer: (id) => lookup(id).destroy(),
    pause: ({ finishRise = false } = {}) => setMotion(false, finishRise),
    play: () => setMotion(true),
    setAutoRotate(enabled, speed = controls.autoRotateSpeed) {
      if (typeof enabled !== 'boolean' || !Number.isFinite(speed)) throw Error('Invalid rotation');
      runtime.autoRotate = enabled;
      controls.autoRotateSpeed = speed;
      runtime.motion();
      return globe;
    },
    resetView: (duration = 0) => globe.pointOfView(center, duration),
    destroy() {
      if (runtime.disposed) return;
      runtime.disposed = true;
      runtime.unbindMotion?.();
      for (const unlink of runtime.links ?? []) unlink();
      for (const layer of runtime.layers.values()) layer.destroy();
      base.destroy();
      const renderer = globe.renderer();
      globe._destructor();
      renderer.forceContextLoss?.();
      if (container?.parentNode === host) container.remove();
    },
  });
  try {
    setStyle(style, surface, texture);
  } catch (e) {
    globe.destroy();
    throw e;
  }
  return globe;
}

// Synchronize camera pose only. Data, styles and legends are independent observations.
export function syncGlobeCameras(left, right) {
  if (!left || !right || left === right) throw Error('Two distinct globes are required');
  const globes = [left, right],
    runtimes = globes.map(globeRuntime);
  if (runtimes.some((r) => r.disposed || r.links?.size)) throw Error('Globe is disposed or already linked');
  let syncing = false,
    unlinked = false;
  const rotation = globes.map((g) => g.controls().autoRotateSpeed);
  function copy(from, to) {
    if (syncing || unlinked) return;
    syncing = true;
    try {
      to.pointOfView(from.pointOfView(), 0);
    } finally {
      syncing = false;
    }
  }
  const listeners = [() => copy(left, right), () => copy(right, left)];
  const followerRotation = runtimes[1].autoRotate;
  right.setAutoRotate(false);
  const unlink = () => {
    if (unlinked) return;
    unlinked = true;
    globes.forEach((g, i) => {
      g.controls().removeEventListener('change', listeners[i]);
      runtimes[i].links.delete(unlink);
    });
    if (!runtimes[1].disposed) right.setAutoRotate(followerRotation, rotation[1]);
  };
  globes.forEach((g, i) => {
    g.controls().addEventListener('change', listeners[i]);
    (runtimes[i].links ??= new Set()).add(unlink);
  });
  copy(left, right);
  return unlink;
}
