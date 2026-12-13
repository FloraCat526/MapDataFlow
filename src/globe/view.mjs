import { checkGlobeProvider } from './data.mjs';
import { createSurface, surfaceOptions } from './surface.mjs';
import { createViz } from './components.mjs';
import { createGlobeLabels, labelOptions } from './labels.mjs';
import { globeRuntime } from './runtime.mjs';
import { finishGlobeRise } from './motion.mjs';
import { acceptsGlobeOption, globeViewRules } from './options.mjs';

function defaultGlobeCenter(fieldOfView) {
  const relative = Math.tan((50 * Math.PI) / 360) / Math.tan((fieldOfView * Math.PI) / 360);
  return { lat: 16, lng: 12, altitude: Math.hypot(1, Math.sqrt(3.1 ** 2 - 1) * relative) - 1 };
}

// A narrow lens gives an atlas-like, nearly parallel view. Scale input sensitivity
// to the apparent globe diameter, not the much larger camera distance.
function configureLens(globe, fieldOfView) {
  const camera = globe.camera();
  if (fieldOfView === camera.fov) return;
  const controls = globe.controls();
  const relative = Math.tan((fieldOfView * Math.PI) / 360) / Math.tan((camera.fov * Math.PI) / 360);
  const radius = globe.getGlobeRadius();
  camera.fov = fieldOfView;
  camera.updateProjectionMatrix();
  function adjust() {
    const distance = camera.position.length() / radius;
    const altitude = Math.hypot(1, Math.sqrt(Math.max(0, distance * distance - 1)) * relative) - 1;
    controls.rotateSpeed = Math.min(1.2, altitude * 0.3);
    controls.zoomSpeed = Math.min(1.2, Math.sqrt(altitude) * 0.5);
    // Keep a usable depth buffer for the graticules and near-surface layers.
    const near = Math.max(0.05, (distance - 6) * radius * 0.05);
    if (Math.abs(camera.near - near) > 0.001) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }
  adjust();
  controls.addEventListener('change', adjust);
  return () => controls.removeEventListener('change', adjust);
}

export function createGlobe(
  host,
  {
    provider,
    GlobeCtor = globalThis.Globe,
    three = globalThis.THREE,
    h3 = globalThis.h3,
    style = 'dots',
    surface = {},
    labels = {},
    texture,
    fieldOfView = 50,
    center = defaultGlobeCenter(fieldOfView),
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
  let currentLabels = labelOptions(labels);
  if (
    !acceptsGlobeOption(globeViewRules.fieldOfView, fieldOfView) ||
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
  const releaseLens = configureLens(globe, fieldOfView);
  controls.autoRotateSpeed = rotationSpeed;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  runtime.motion();
  const lookup = (id) => {
    const found = runtime.layers.get(id);
    if (!found) throw Error('Unknown globe layer: ' + id);
    return found;
  };
  let light;
  const setLabels = (patch) => {
    if (runtime.disposed) throw Error('Globe has been destroyed');
    const options = labelOptions(patch, currentLabels);
    const next = createGlobeLabels(globe, three, options, base.style === 'atlas-light');
    runtime.labels?.destroy();
    runtime.labels = next;
    currentLabels = options;
    runtime.motion();
    return globe;
  };
  const setStyle = (preset, settings = {}, url) => {
    if (runtime.disposed) throw Error('Globe has been destroyed');
    globe.surfaceReady = base.set(preset, settings, url).then((applied) => {
      if (applied) runtime.surfaceLoaded = true;
      return applied;
    });
    if (light !== (preset === 'atlas-light')) {
      light = preset === 'atlas-light';
      if (currentLabels.mode !== 'none') setLabels({});
    }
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
    setLabels,
    getLabels: () => labelOptions({}, currentLabels),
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
      releaseLens?.();
      runtime.unbindMotion?.();
      runtime.labels?.destroy();
      runtime.labels = null;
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
