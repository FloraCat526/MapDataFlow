export function canRise(layer, style) {
  return style.riseDuration > 0 && layer.motion && !layer.runtime.staticMotion && !layer.timeline.finished;
}

// Morph from a sphere to the resting surface. Three.js uses these same vertices for picking.
// A smooth surface also needs radial normals when flat. Vertical cell walls keep their own normals.
export function addFlatTarget(geometry, radius, three, smooth = false) {
  const surface = geometry.getAttribute('position');
  const flat = surface.clone();
  const normals = smooth ? surface.clone() : null;
  const v = new three.Vector3();
  for (let i = 0; i < surface.count; i++) {
    v.fromBufferAttribute(surface, i).normalize();
    normals?.setXYZ(i, v.x, v.y, v.z);
    flat.setXYZ(i, v.x * radius, v.y * radius, v.z * radius);
  }
  geometry.morphAttributes.position = [flat];
  if (normals) geometry.morphAttributes.normal = [normals];
}

// One clock per layer survives packet replacement. A hidden or paused layer never owes
// the next frame the time it spent off screen.
export function prepareGlobeMotion(layer) {
  const { packet, style, timeline } = layer;
  if (packet.cycle) packet.cycle(timeline.phase);
  if (packet.rise) applyGlobeRise(layer);
  else if (style.riseDuration !== undefined) timeline.finished = true;
}

export function finishGlobeRise(layer) {
  if (!layer.packet?.rise) return;
  layer.timeline.finished = true;
  layer.packet.rise(1);
  layer.packet.rise = null;
}

function applyGlobeRise(layer) {
  const { timeline, style, packet } = layer;
  const t = Math.max(0, (timeline.elapsed - style.riseDelay) / style.riseDuration);
  if (t >= 1) return finishGlobeRise(layer);
  // Smooth acceleration and a longer ease-out. No bounce beyond the encoded value.
  packet.rise(t * t * (2 - t) ** 2);
}

export function advanceGlobeMotion(layer, now) {
  const { timeline, style, packet, runtime } = layer;
  if (!packet?.cycle && !packet?.rise) return;
  if (layer.paused || !layer.visible || layer.destroyed || globalThis.document?.hidden) {
    timeline.last = null;
    return;
  }
  if (!timeline.started && runtime.hosted) {
    const object = packet.custom[0].object;
    // Wait for the texture and Globe.GL's opening scale transition before raising the data.
    if (!runtime.surfaceLoaded || !object.parent || object.matrixWorld.getMaxScaleOnAxis() < 0.999) return;
    for (let node = object.parent; node; node = node.parent) if (!node.visible) return;
  }
  timeline.started = true;
  const delta = timeline.last == null ? 0 : Math.max(0, now - timeline.last);
  timeline.elapsed += delta;
  timeline.last = now;
  if (packet.rise) applyGlobeRise(layer);
  if (packet.cycle) {
    timeline.phase = (timeline.phase + delta / style.duration) % 1;
    packet.cycle(timeline.phase);
  }
}

// Update geometry before Three.js uploads attributes and uses them for this frame.
// Use the host's render loop and preserve its scene callback.
export function bindGlobeMotion(globe, runtime) {
  const scene = globe.scene?.();
  if (!scene?.isScene) return;
  const previous = scene.onBeforeRender;
  function beforeFrame(...args) {
    previous.apply(this, args);
    // Camera controls also work with motion paused and reduced-motion preferences.
    runtime.labels?.render();
    const now = performance.now();
    let active = false;
    for (const layer of runtime.layers.values()) {
      if (!layer.visible || layer.paused) continue;
      advanceGlobeMotion(layer, now);
      if (layer.packet.rise || layer.packet.cycle) active = true;
    }
    // Release the render hook after the last one-shot animation.
    if (!active && !runtime.labels) runtime.motion();
  }
  function resetClocks() {
    for (const layer of runtime.layers.values()) layer.timeline.last = null;
  }
  scene.onBeforeRender = beforeFrame;
  globalThis.document?.addEventListener('visibilitychange', resetClocks);
  return () => {
    if (scene.onBeforeRender === beforeFrame) scene.onBeforeRender = previous;
    globalThis.document?.removeEventListener('visibilitychange', resetClocks);
  };
}
