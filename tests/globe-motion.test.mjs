import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeGlobe, feature, sampleAt } from './globe-fixtures.mjs';
import { createViz } from '../src/globe/index.mjs';
import { globeRuntime } from '../src/globe/runtime.mjs';
import { advanceGlobeMotion } from '../src/globe/motion.mjs';

const data = [feature(0, 0, 12), feature(50, -18, 6)];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} differs from ${b}`);

test('bubbles and pulse points loop out of phase without changing marker area or location', () => {
  for (const effect of ['bubble', 'pulse']) {
    const globe = fakeGlobe();
    const layer = createViz(globe, { effect, data });
    const points = layer.packet.custom[0].object;
    const { progress, breathIntensity, ringSpan } = points.material.uniforms;
    assert.ok(breathIntensity.value > 0);
    assert.equal(ringSpan.value > 0, effect === 'pulse');
    const attributes = points.geometry.attributes;
    assert.notEqual(attributes.phase.getX(0), attributes.phase.getX(1));
    const saved = ['position', 'radius', 'strength'].map((k) => attributes[k].array.slice());
    const duration = layer.style.duration;
    advanceGlobeMotion(layer, 5);
    advanceGlobeMotion(layer, 5 + duration / 4);
    near(progress.value, 0.25);
    advanceGlobeMotion(layer, 5 + duration * 1.5);
    near(progress.value, 0.5);
    for (const [i, key] of ['position', 'radius', 'strength'].entries())
      assert.deepEqual(attributes[key].array, saved[i]);
    layer.pause();
    advanceGlobeMotion(layer, 20000);
    layer.play();
    advanceGlobeMotion(layer, 30000);
    near(progress.value, 0.5);
    layer.setVisible(false).setVisible(true);
    advanceGlobeMotion(layer, 40000);
    near(progress.value, 0.5);
    layer.setStyle({ duration: 4000 });
    const updated = layer.packet.custom[0].object.material.uniforms;
    near(updated.progress.value, 0.5);
    advanceGlobeMotion(layer, 41000);
    near(updated.progress.value, 0.75);
    layer.destroy();
  }
});

test('a single anchored cylinder grows every column and keeps its glow and hit geometry aligned', () => {
  const globe = fakeGlobe();
  const layer = createViz(globe, {
    effect: 'column',
    data,
    style: {
      height: [0.1, 0.2],
      glow: true,
      altitude: 0.004,
      riseDuration: 1000,
      riseDelay: 200,
    },
  });
  const [body, tips] = layer.packet.custom.map((x) => x.object);
  const matrices = body.instanceMatrix.array.slice();
  function check(amount) {
    near(body.geometry.attributes.position.getY(0), amount);
    near(tips.geometry.attributes.position.getZ(0), 100.45 + amount * 20);
    const hit = sampleAt(layer, 0);
    assert.equal(hit.value, 12);
    near(hit.radius, 100.4 + amount * 20);
    assert.deepEqual(body.instanceMatrix.array, matrices);
  }
  check(0);
  advanceGlobeMotion(layer, 0);
  advanceGlobeMotion(layer, 200);
  check(0);
  advanceGlobeMotion(layer, 700);
  check(0.5625);
  layer.pause();
  advanceGlobeMotion(layer, 9000);
  check(0.5625);
  layer.play();
  advanceGlobeMotion(layer, 9300);
  check(0.5625);
  advanceGlobeMotion(layer, 9800);
  check(1);
  assert.equal(layer.packet.rise, null);
  layer.setStyle({ color: '#ffaa11' }).setData(data.slice(0, 1));
  assert.ok(!layer.packet.rise);
  near(layer.packet.custom[0].object.geometry.attributes.position.getY(0), 1);
  layer.destroy();
});

test('smooth and sharp heat surfaces rise with continuous picking and fixed colors', () => {
  for (const shape of [{}, { sharpness: 2, threshold: 0.08, heightScale: 'sqrt' }]) {
    const layer = createViz(fakeGlobe(), {
      effect: 'heat-surface',
      data: [feature(0, 0, 3)],
      style: {
        ...shape,
        pickable: true,
        bandwidth: 3,
        altitude: 0.003,
        height: 0.2,
        riseDuration: 1000,
      },
    });
    const mesh = layer.packet.custom[0].object;
    assert.equal(mesh.morphTargetInfluences[0], 1);
    const colors = mesh.geometry.attributes.color.array.slice();
    const peak = () => sampleAt(layer, 0);
    near(peak().radius, 100.3);
    advanceGlobeMotion(layer, 100);
    advanceGlobeMotion(layer, 600);
    near(peak().radius, 100.3 + 0.5625 * 20);
    near(peak().value, 1);
    assert.deepEqual(mesh.geometry.attributes.color.array, colors);
    layer.setVisible(false);
    advanceGlobeMotion(layer, 3600);
    layer.setVisible(true);
    advanceGlobeMotion(layer, 6100);
    near(peak().radius, 100.3 + 0.5625 * 20);
    layer.setStyle({ intensity: 0.75 });
    near(peak().radius, 100.3 + 0.5625 * 20);
    advanceGlobeMotion(layer, 6600);
    near(peak().radius, 120.3);
    assert.equal(layer.packet.rise, null);
    layer.setData(data);
    assert.ok(!layer.packet.rise);
    assert.equal(layer.packet.custom[0].object.morphTargetInfluences, undefined);
    near(peak().radius, 120.3);
    layer.destroy();
  }
});

test('hexagon tops, outlines and picked cells rise together without changing the aggregate', () => {
  const globe = fakeGlobe();
  const layer = createViz(globe, {
    effect: 'hexagon',
    data: [feature(0, 0, 2), feature(0, 0, 5)],
    style: { resolution: 2, aggregation: 'sum', height: 0.1, strokeColor: '#123456', riseDuration: 1000 },
  });
  const [cell] = layer.rows;
  assert.equal(cell.value, 7);
  assert.equal(cell.count, 2);
  const mesh = layer.packet.custom[0].object;
  const [outline] = mesh.children;
  assert.equal(mesh.morphTargetInfluences, outline.morphTargetInfluences);
  function check(fraction) {
    const r = 100 + fraction * 10;
    const hit = sampleAt(layer, cell.lng, cell.lat);
    assert.equal(hit.id, cell.id);
    assert.equal(hit.value, 7);
    near(hit.radius, r);
    const start = outline.geometry.morphAttributes.position[0];
    const end = outline.geometry.attributes.position;
    const amount = 1 - outline.morphTargetInfluences[0];
    for (let i = 0; i < end.count; i++) {
      const xyz = ['getX', 'getY', 'getZ'].map((get) => start[get](i) * (1 - amount) + end[get](i) * amount);
      near(Math.hypot(...xyz), r);
    }
  }
  advanceGlobeMotion(layer, 0);
  check(0);
  advanceGlobeMotion(layer, 500);
  check(0.5625);
  advanceGlobeMotion(layer, 1000);
  check(1);
  layer.setStyle({ aggregation: 'mean' });
  assert.equal(layer.rows[0].value, 3.5);
  assert.ok(!layer.packet.rise);
  layer.destroy();
});

test('static mode and zero duration bypass the intro, and flat heat never acquires relief', () => {
  for (const effect of ['column', 'hexagon', 'heat-surface']) {
    for (const options of [
      { motion: false },
      { style: { riseDuration: 0, riseDelay: 400 } },
      { staticMotion: true },
    ]) {
      const globe = fakeGlobe();
      const { staticMotion = false, ...params } = options;
      globeRuntime(globe).staticMotion = staticMotion;
      const layer = createViz(globe, { effect, data, ...params });
      assert.ok(!layer.packet.rise);
      const obj = layer.packet.custom[0].object;
      if (effect === 'column') near(obj.geometry.attributes.position.getY(0), 1);
      else assert.equal(obj.morphTargetInfluences, undefined);
      layer.destroy();
    }
  }
  const globe = fakeGlobe();
  for (const effect of ['points', 'heatmap']) {
    const layer = createViz(globe, { effect, data });
    assert.ok(!layer.packet.rise && !layer.packet.cycle);
  }
  const frozen = createViz(globe, { effect: 'bubble', data, motion: false });
  assert.ok(!frozen.packet.cycle);
});

test('scene motion waits for a visible globe and restores the previous hook when an intro ends', (t) => {
  const globe = fakeGlobe();
  const scene = globe.scene();
  const rt = globeRuntime(globe);
  rt.hosted = true;
  let now = 0,
    seen = 0;
  t.mock.method(performance, 'now', () => now);
  const previous = (scene.onBeforeRender = function () {
    assert.equal(this, scene);
    seen++;
  });
  const layer = createViz(globe, { effect: 'column', data, style: { riseDuration: 1000 } });
  const obj = layer.packet.custom[0].object;
  scene.add(obj);
  const tick = (ms) => {
    now = ms;
    scene.updateMatrixWorld();
    scene.onBeforeRender();
  };
  tick(0);
  tick(3000);
  rt.surfaceLoaded = true;
  scene.scale.setScalar(0.3);
  tick(4000);
  assert.equal(layer.timeline.started, false);
  scene.scale.setScalar(1);
  tick(5000);
  near(obj.geometry.attributes.position.getY(0), 0);
  tick(5500);
  near(obj.geometry.attributes.position.getY(0), 0.5625);
  tick(6000);
  near(obj.geometry.attributes.position.getY(0), 1);
  assert.equal(seen, 6);
  assert.equal(scene.onBeforeRender, previous);
  const pulse = createViz(globe, { effect: 'pulse', data });
  assert.notEqual(scene.onBeforeRender, previous);
  pulse.destroy();
  assert.equal(scene.onBeforeRender, previous);
});
