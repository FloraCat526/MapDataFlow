import assert from 'node:assert/strict';
import test from 'node:test';
import * as three from 'three';
import * as h3 from 'h3-js';
import { fakeGlobe, feature, sampleAt } from './globe-fixtures.mjs';
import { createViz } from '../src/globe/index.mjs';

test('releasing an old globe layer preserves data owned by another effect', () => {
  const globe = fakeGlobe();
  const flight = createViz(globe, {
    effect: 'flight',
    data: [{ id: 'route', source: [10, 11], target: [20, 21] }],
  });
  const region = createViz(globe, {
    effect: 'choropleth',
    data: [
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 0],
            ],
          ],
        },
        properties: { value: 10 },
      },
    ],
  });
  const columns = createViz(globe, {
    effect: 'column',
    data: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [20, 21] }, properties: { value: 2 } }],
  });

  const body = columns.packet.custom[0];
  const [arc] = flight.packet.custom;
  assert.equal(globe.customLayerData().length, 3);
  globe.onCustomLayerHover()(arc);
  assert.equal(arc.hovered, true);
  assert.equal(body.hovered, false);
  flight.destroy();
  assert.deepEqual(globe.customLayerData(), [body]);
  assert.equal(globe.polygonsData()[0].value, 10);
  assert.equal(globe.controls().autoRotate, true);
  region.destroy();
  assert.deepEqual(globe.polygonsData(), []);
  assert.equal(globe.customLayerData()[0], body);
  columns.destroy();
  assert.deepEqual(globe.customLayerData(), []);
  assert.equal(globe.controls().autoRotate, false);
});

test('a replacement layer restores rotation only when motion is enabled', () => {
  const globe = fakeGlobe();
  const data = [{ id: 'route', source: [10, 11], target: [20, 21] }];
  for (const motion of [true, false, true]) {
    const layer = createViz(globe, { effect: 'flight', motion, data });
    assert.equal(globe.controls().autoRotate, motion);
    layer.destroy();
    assert.equal(globe.controls().autoRotate, false);
  }
});

test('the globe factory rejects unknown effects', () => {
  assert.throws(() => createViz(fakeGlobe(), { effect: 'unknown', data: [] }), /Unknown globe visualization/);
});

const routes = [
  { id: 'a', source: [105, 20], target: [-40, 50], people: 1 },
  { id: 'b', source: [80, 10], target: [114, 20], people: 5 },
  { id: 'c', source: [105, 20], target: [80, 10], people: 9 },
];

test('flight layers keep every origin, aggregate by ID and isolate updates and callbacks', () => {
  const globe = fakeGlobe();
  const picked = [];
  const layer = createViz(globe, {
    effect: 'flight',
    id: 'a',
    data: routes,
    valueField: 'people',
    style: {
      width: [0.1, 0.9],
      duration: 1900,
      trailLength: 0.17,
      colors: ['#000000', '#ffffff'],
    },
    onPick: (row, event, owner) => picked.push([row.id, event.type, owner.id]),
  });
  const second = createViz(globe, {
    effect: 'flight',
    id: 'b',
    data: routes.slice(1),
    style: { endpoints: false, trail: false },
  });
  const [first, endpoints] = layer.packet.custom;
  assert.equal(endpoints.object.geometry.getAttribute('position').count, 4);
  assert.equal(globe.customLayerData().length, 3);
  const route = first.object.geometry.getAttribute('route');
  const widths = new Set(Array.from({ length: route.count }, (_, i) => route.getX(i).toFixed(1)));
  assert.deepEqual([...widths], ['0.1', '0.5', '0.9']);
  first.row = layer.rows[0];
  globe.onCustomLayerClick()(first, { type: 'click' });
  assert.deepEqual(picked, [['a', 'click', 'a']]);
  layer.pause();
  first.object.onBeforeRender();
  first.object.onBeforeRender();
  assert.equal(first.object.material.uniforms.progress.value, 0);
  assert.equal(globe.controls().autoRotate, true);
  layer.play().setVisible(false);
  globe.onCustomLayerClick()(first, { type: 'click' });
  assert.equal(picked.length, 1);
  assert.deepEqual(globe.customLayerData(), second.packet.custom);
  layer
    .setVisible(true)
    .setStyle({ color: '#fefefe', trail: false, altitude: 0.25 })
    .setData(routes.slice(1));
  assert.equal(globe.customLayerData().length, 3);
  assert.equal(layer.style.altitude, 0.25);
  assert.deepEqual(layer.style.colors, ['#fefefe']);
  layer.setStyle({ arcScale: 0.2 });
  assert.equal(layer.style.altitude, undefined);
  assert.equal(layer.style.arcScale, 0.2);
  second.destroy();
  assert.equal(globe.customLayerData().length, 2);
  assert.throws(() => second.setData(routes), /destroyed/);
  layer.destroy();
  layer.destroy();
  assert.deepEqual(globe.customLayerData(), []);
});

test('the initial flight view fits the sampled arcs in both narrow and wide viewports', () => {
  const globe = fakeGlobe();
  const layer = createViz(globe, {
    effect: 'flight',
    data: [
      { source: [-120, 18], target: [-35, 36] },
      { source: [100, 7], target: [-171, -45] },
    ],
    style: { arcScale: 0.42 },
  });
  const radius = globe.getGlobeRadius();
  const position = layer.packet.custom[0].object.geometry.getAttribute('position');
  for (const [width, height, lat, lng] of [
    [320, 620, 16, 103],
    [1280, 820, 38, -55],
  ]) {
    const camera = new three.PerspectiveCamera(50, width / height, 1, 10000);
    const eye = globe.getCoords(lat, lng);
    const scaleY = camera.projectionMatrix.elements[5];
    const scaleX = camera.projectionMatrix.elements[0];
    const distance = layer.packet.fitDistance(eye, scaleX, scaleY);
    camera.position.copy(eye).setLength(distance * radius);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const v = new three.Vector3();
    let max = 0;
    for (let i = 0; i < position.count; i += 2) {
      v.fromBufferAttribute(position, i).project(camera);
      max = Math.max(max, Math.abs(v.x), Math.abs(v.y));
    }
    // The outermost point fits exactly, with no wasted space from a bounding sphere.
    assert.ok(Math.abs(1 - max) < 1e-6);
  }
  layer.destroy();
});

test('rejected updates are atomic and accessors receive the original filtered feature', () => {
  const globe = fakeGlobe();
  const events = routes.map(({ id, source, people }) => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: source },
    properties: { people, sensitive: id },
  }));
  const layer = createViz(globe, {
    effect: 'column',
    id: 'high',
    data: events,
    valueField: 'people',
    filter: { min: 4 },
    getColor: (row, index, feature) => (feature.properties.sensitive === 'b' ? '#ff0000' : '#ffffff'),
    getHeight: (row) => row.value * 0.1,
    getRadius: (row, i) => 0.1 + i,
  });
  const points = globe.customLayerData();
  const mesh = points[0].object;
  assert.equal(mesh.count, 2);
  const transform = new three.Matrix4(),
    color = new three.Color();
  mesh.getMatrixAt(0, transform);
  const v = new three.Vector3().setFromMatrixScale(transform);
  assert.ok(Math.abs(v.y - 50) < 1e-4);
  mesh.getColorAt(0, color);
  assert.equal(color.getHexString(), 'ff0000');
  mesh.getMatrixAt(1, transform);
  v.setFromMatrixScale(transform);
  assert.ok(Math.abs(v.x - 100 * Math.sin((1.1 * Math.PI) / 180)) < 1e-5);
  assert.throws(() => createViz(globe, { effect: 'flight', id: 'high', data: routes }), /Duplicate/);
  assert.throws(() => layer.setData([]), /point/);
  assert.throws(() => layer.setStyle({ radius: 90 }), /radius/);
  assert.throws(() => layer.setData(events.slice(0, 1)), /Empty/);
  assert.throws(() => createViz(globe, { effect: 'flight', data: routes, getWidth: () => -2 }), /width/);
  assert.throws(
    () => createViz(globe, { effect: 'flight', data: routes, style: { width: [0.1, 0.5] } }),
    /weight/
  );
  assert.throws(() => createViz(globe, { effect: 'points', data: events, getHeight: () => 2 }), /option/);
  assert.throws(
    () => createViz(globe, { effect: 'column', data: events, valueField: 'people', getColor: () => 'bad' }),
    /getColor/
  );
  assert.equal(globe.customLayerData(), points);
  assert.equal(layer.count, 2);
});

test('actual GPU buffers retain per-feature brightness, pulse area and dispose only replaced resources', () => {
  const globe = fakeGlobe();
  const layers = [1, 2].map((n) =>
    createViz(globe, {
      effect: 'bubble',
      id: String(n),
      data: [feature(5, 0, 0), feature(20, 40, 50), feature(60, 60, 100)],
      style: {
        pulse: true,
        glow: true,
        glowRadius: 9,
        blend: 'additive',
        radius: [1, 7],
        intensity: [0, 1.4],
      },
    })
  );
  const cloud = layers[0].packet.custom[0].object;
  assert.equal(cloud.isPoints, true);
  assert.deepEqual([...cloud.geometry.getAttribute('radius').array], [1, 5, 7]);
  assert.ok(Math.abs(cloud.geometry.getAttribute('strength').getX(1) - 0.7) < 1e-6);
  assert.equal(cloud.material.blending, three.AdditiveBlending);
  assert.equal(cloud.material.uniforms.halo.value, 9);
  let released = 0;
  cloud.geometry.addEventListener('dispose', () => released++);
  cloud.material.addEventListener('dispose', () => released++);
  layers[0].setVisible(false).setVisible(true);
  assert.equal(released, 0);
  layers[0].setStyle({ glow: false });
  assert.equal(released, 2);
  assert.equal(layers[0].packet.custom[0].object.material.uniforms.halo.value, 0);
  assert.equal(layers[1].packet.custom[0].object.material.uniforms.halo.value, 9);
});

test('actual H3 meshes include date-line, polar and pentagonal cells with correct sums', () => {
  const globe = fakeGlobe();
  const id = h3.getPentagons(2)[0];
  const [lat, lng] = h3.cellToLatLng(id);
  const layer = createViz(globe, {
    effect: 'hexagon',
    data: [feature(180, 45, 2), feature(-180, 45, 3), feature(lng, lat, 11), feature(0, 90, 7)],
    style: { resolution: 2, aggregation: 'sum', strokeColor: '#111111' },
  });
  assert.equal(layer.count, 3);
  assert.equal(layer.rows[0].value, 5);
  assert.equal(layer.rows.find((r) => r.id === id).value, 11);
  assert.equal(layer.packet.custom.length, 1);
  const mesh = layer.packet.custom[0].object;
  assert.ok(mesh.geometry.getAttribute('position').array.every(Number.isFinite));
  assert.equal(mesh.children[0].isLineSegments, true);
});

test('flat heat stays at a fixed radius and raised heat displaces only high density areas', () => {
  const globe = fakeGlobe();
  const data = [feature(0, 0, 3)];
  for (const effect of ['heatmap', 'heat-surface']) {
    const layer = createViz(globe, {
      effect,
      data,
      style: { bandwidth: 6, altitude: 0.001, ...(effect === 'heat-surface' ? { height: 0.2 } : {}) },
    });
    const mesh = layer.packet.custom[0].object;
    assert.equal(mesh.material.depthWrite, effect === 'heat-surface');
    const positions = mesh.geometry.getAttribute('position');
    const geo = new three.Vector3();
    let min = Infinity,
      max = -Infinity;
    for (let i = 0; i < positions.count; i++) {
      const distance = geo.fromBufferAttribute(positions, i).length();
      min = Math.min(min, distance);
      max = Math.max(max, distance);
    }
    assert.ok(Math.abs(min - 100.1) < 0.001);
    assert.ok(Math.abs(max - (effect === 'heatmap' ? 100.1 : 120.1)) < 0.001);
    layer.destroy();
  }
});

test('a cross-date-line route uses the short arc, stays above ground and picks a single route in a mesh', () => {
  const globe = fakeGlobe();
  const layer = createViz(globe, {
    effect: 'flight',
    data: [
      { id: 'cross', source: [170, 0], target: [-170, 0] },
      { id: 'opposite', source: [0, 30], target: [180, -30] },
    ],
    style: { endpoints: false, width: 2 },
  });
  const { object } = layer.packet.custom[0];
  const position = object.geometry.getAttribute('position');
  const route = object.geometry.getAttribute('route');
  const vec = new three.Vector3();
  for (let i = 0; i < position.count; i++) {
    vec.fromBufferAttribute(position, i);
    assert.ok(vec.length() >= 100);
    if (route.getZ(i) === 0) assert.ok(vec.z < -98);
  }
  const camera = new three.PerspectiveCamera(50, 1, 0.1, 500);
  camera.position.set(0, 0, -300);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const ray = new three.Raycaster();
  ray.setFromCamera({ x: 0, y: 0 }, camera);
  const hits = ray.intersectObject(object, false);
  assert.equal(hits.length, 1);
  assert.equal(layer.packet.custom[0].row.id, 'cross');
});

test('a shaped heat surface draws one continuous field with a shared summit between nearby inputs', () => {
  const globe = fakeGlobe();
  const layer = createViz(globe, {
    effect: 'heat-surface',
    motion: false,
    data: [feature(-1, 0, 2), feature(1, 0, 2)],
    weight: 'value',
    style: {
      bandwidth: 3,
      altitude: 0.001,
      threshold: 0.1,
      height: 0.2,
      sharpness: 2,
      heightScale: 'linear',
      pickable: true,
    },
  });
  assert.equal(layer.group, 'heat');
  assert.equal(layer.packet.custom.length, 1);
  const mesh = layer.packet.custom[0].object;
  assert.equal(mesh.isMesh, true);
  assert.ok(!mesh.isInstancedMesh);
  assert.equal(mesh.material.depthWrite, true);
  const peak = sampleAt(layer, 0);
  assert.equal(peak.label, '相对热度');
  assert.ok(Math.abs(peak.value - 1) < 1e-6);
  assert.ok(Math.abs(peak.radius - 120.1) < 1e-4);
  for (const lng of [-1, 1]) {
    const point = sampleAt(layer, lng);
    assert.ok(point.value < peak.value && point.radius < peak.radius);
  }
  // A cold shoulder has a color, but only density above the threshold changes its radius.
  const shoulder = sampleAt(layer, 7);
  assert.ok(shoulder.value > 0 && shoulder.value < 0.1);
  assert.ok(Math.abs(shoulder.radius - 100.1) < 1e-4);
  const slope = sampleAt(layer, 3);
  const fraction = (slope.value - 0.1) / 0.9;
  assert.ok(Math.abs(slope.radius - 100.1 - 20 * (1 - Math.sqrt(1 - fraction))) < 1e-4);
  const positions = mesh.geometry.getAttribute('position').array;
  assert.ok(positions.length < 3 * 10000);
  layer.setStyle({ intensity: 0.7, colors: ['#0011ff', '#ff2200'], scale: 'log' });
  assert.deepEqual(layer.packet.custom[0].object.geometry.getAttribute('position').array, positions);
  layer.setStyle({ sharpness: 3 });
  assert.ok(sampleAt(layer, 3).radius < slope.radius);
  assert.ok(Math.abs(sampleAt(layer, 3).value - slope.value) < 1e-6);
  layer.setStyle({ heightScale: 'sqrt', sharpness: 2 });
  assert.ok(sampleAt(layer, 3).radius > slope.radius);
  assert.ok(Math.abs(sampleAt(layer, 0).radius - peak.radius) < 1e-4);
  layer.setVisible(false);
  assert.equal(sampleAt(layer, 0), null);
  layer.setVisible(true).setStyle({ opacity: 0 });
  assert.equal(sampleAt(layer, 0), null);
  layer.destroy();
});

test('weighted heat surfaces join the date line, share each polar vertex and allow all-zero data', () => {
  const data = [
    feature(-180, 0, 2),
    feature(180, 0, 3),
    feature(0, 0, 10),
    feature(47, 90, 1),
    feature(-60, -90, 7),
  ];
  const layer = createViz(fakeGlobe(), {
    effect: 'heat-surface',
    data,
    valueField: 'value',
    style: { bandwidth: 3, pickable: true },
  });
  const west = sampleAt(layer, -179.99),
    east = sampleAt(layer, 179.99);
  assert.ok(Math.abs(west.value - 0.5) < 0.001 && Math.abs(east.value - west.value) < 1e-6);
  assert.ok(west.lng < -179.9 && east.lng > 179.9);
  const geo = layer.packet.custom[0].object.geometry;
  const position = geo.getAttribute('position');
  assert.ok(geo.getAttribute('normal').array.every(Number.isFinite));
  const poles = [];
  for (let i = 0; i < position.count; i++) {
    if (Math.hypot(position.getX(i), position.getZ(i)) < 1e-6) poles.push(geo.getAttribute('uv').getX(i));
  }
  assert.equal(poles.length, 2);
  assert.ok(Math.abs(poles[0] - 0.1) < 1e-6 && Math.abs(poles[1] - 0.7) < 1e-6);
  assert.throws(() => layer.setData([feature(0, 0, -1)]), /nonnegative/);
  assert.throws(
    () =>
      createViz(fakeGlobe(), {
        effect: 'heat-surface',
        data: [feature(2, 1, 20), feature(3, 1, -1)],
        weight: 'value',
        filter: { min: 1 },
      }),
    /nonnegative/
  );
  assert.throws(() => layer.setStyle({ radius: 0.1 }), /radius/);
  assert.equal(layer.packet.custom[0].object.geometry, geo);
  layer.setData([feature(0, 0, 0)]);
  assert.equal(layer.packet.custom[0].object.geometry.index.count, 0);
  assert.equal(sampleAt(layer, 0), null);
  layer.destroy();
  const counted = createViz(fakeGlobe(), {
    effect: 'heat-surface',
    data,
    style: { bandwidth: 3, pickable: true },
  });
  assert.ok(Math.abs(sampleAt(counted, 0).value - 0.5) < 1e-5);
  assert.ok(Math.abs(sampleAt(counted, -179.99).value - 1) < 0.001);
  counted.destroy();
});
