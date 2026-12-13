import assert from 'node:assert/strict';
import test from 'node:test';
import * as three from 'three';
import { getCapabilities } from '../src/index.mjs';
import { COMPONENTS, createGlobe, listGlobePlaces } from '../src/globe/index.mjs';
import { globeLabelPlaces, labelOptions, layoutGlobeLabels } from '../src/globe/labels.mjs';
import { globeLabelRules } from '../src/globe/options.mjs';
import { surfaceOptions } from '../src/globe/surface.mjs';
import { fakeGlobe } from './globe-fixtures.mjs';

test('star relief and optional place names are independent of the nine data layers', async () => {
  const catalog = (await getCapabilities()).globe.providers['globe.gl'];
  assert.equal(Object.keys(COMPONENTS).length, 9);
  assert.ok(catalog.styles.includes('atlas-stars'));
  assert.deepEqual(catalog.labels.modes, globeLabelRules.mode);
  assert.deepEqual(catalog.labels.languages, globeLabelRules.language);
  const preset = surfaceOptions('atlas-stars');
  assert.ok(preset.stars && preset.graticules && preset.bumpScale > 0);
  assert.equal(surfaceOptions('atlas-stars', { stars: false }).stars, false);
  assert.equal(surfaceOptions('dots').stars, false);
  assert.deepEqual(globeLabelPlaces(labelOptions({})), []);
  const names = listGlobePlaces();
  assert.ok(names.countries.includes('中国') && names.cities.includes('喀什'));
  names.cities.length = 0;
  assert.ok(listGlobePlaces('en').cities.includes('Reykjavik'));
  const all = globeLabelPlaces(labelOptions({ mode: 'both' }));
  assert.ok(all.length > 200);
  for (const { lat, lng } of all) assert.ok(Math.abs(lat) <= 90 && Math.abs(lng) <= 180);
  for (const locale of ['zh', 'en']) {
    const { cities, countries } = listGlobePlaces(locale);
    assert.equal(cities.length, new Set(cities).size);
    assert.equal(countries.length, new Set(countries).size);
    assert.equal(cities.length + countries.length, all.length);
  }
});

test('lists are copied, validated by type and preserved when changing language or mode', () => {
  const cities = ['Tokyo', '北京'];
  const options = labelOptions({
    mode: 'cities',
    cities,
    countries: ['India', '中国'],
    language: 'en',
    highlight: '北京',
  });
  cities.push('Sydney');
  const read = (patch) => globeLabelPlaces(labelOptions(patch, options)).map((p) => p.name);
  assert.deepEqual(read({}), ['Beijing', 'Tokyo']);
  assert.deepEqual(read({ mode: 'countries', language: 'zh', highlight: 'India' }), ['印度', '中国']);
  assert.deepEqual(read({ mode: 'none' }), []);
  assert.equal(read({ mode: 'both' }).length, 4);
  assert.ok(read({ cities: [] }).length > 2);
  assert.throws(() => listGlobePlaces('wrong'), /language/);
  for (const invalid of [
    null,
    [],
    false,
    { mode: 'all' },
    { language: 'cn' },
    { cities: ['中国'] },
    { countries: ['Beijing'] },
    { highlight: '<a>' },
    { maxCount: 0 },
    { maxCount: 65 },
    { fontSize: 15.4 },
    { color: 'red' },
    { highlightColor: '#fff' },
    { toString: 42 },
  ])
    assert.throws(() => labelOptions(invalid), /labels/);
});

function arrange(rows, { fov = 50, distance = 3, lng = 0, maxCount = 20, offset = 0 } = {}) {
  const globe = fakeGlobe();
  const camera = new three.PerspectiveCamera(fov, 1, 0.05, 15000);
  const radius = globe.getGlobeRadius();
  camera.position.copy(globe.getCoords(0, lng, distance - 1));
  camera.lookAt(0, 0, 0);
  if (offset) camera.setViewOffset(700, 700, -offset, 0, 700, 700);
  camera.updateMatrixWorld();
  const matrix = new three.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const places = rows.map(([lat, lon, name]) => ({
    name,
    city: true,
    position: globe.getCoords(lat, lon),
    anchor: 14,
    width: 80,
    height: 70,
    pinHeight: 22,
  }));
  return layoutGlobeLabels(
    places,
    { maxCount, fontSize: 15 },
    {
      eye: camera.position,
      radius,
      transform: matrix,
      width: 700,
      height: 700,
      focalLength: 350 * camera.projectionMatrix.elements[5],
    }
  );
}

test('place names follow rotation, camera offset, overlap priority and the perspective horizon', () => {
  const rows = [
    [0, 0, 'front'],
    [1, 1, 'neighbor'],
    [0, 50, 'east'],
    [0, 75, 'past tangent'],
    [0, 180, 'back'],
  ];
  assert.deepEqual(
    arrange(rows).map((b) => b.place.name),
    ['front', 'east']
  );
  assert.deepEqual(
    arrange(rows, { lng: 180 }).map((b) => b.place.name),
    ['back']
  );
  assert.deepEqual(
    arrange(rows, { maxCount: 1 }).map((b) => b.place.name),
    ['front']
  );
  const shifted = arrange(rows, { offset: 93 })[0];
  assert.ok(Math.abs((shifted.l + shifted.r) / 2 - 443) < 1e-5);
  const seam = arrange(
    [
      [0, 179.9, 'one'],
      [0, -179.9, 'two'],
    ],
    { lng: 180 }
  );
  assert.equal(seam.length, 1);
  const [edge] = arrange([[-70, 0, 'limb']], { fov: 5, distance: 25.65 });
  assert.ok(edge.above && edge.marker > edge.t && edge.b <= 700);
});

// Exercise the real Three.js geometry, matrices and disposal path without requiring a GPU or a CDN.
test('paused labels track the camera, preserve data and release their render hook and textures', async (t) => {
  const globe = fakeGlobe();
  const scene = globe.scene();
  const before = scene.onBeforeRender;
  const camera = new three.PerspectiveCamera(50, 1, 0.05, 125000);
  const renderer = {
    capabilities: { maxTextureSize: 2048 },
    setPixelRatio() {},
    getPixelRatio: () => 1,
    domElement: {},
  };
  const material = new three.MeshPhongMaterial();
  const globeMesh = new three.Mesh(new three.SphereGeometry(100), material);
  scene.add(globeMesh);
  Object.assign(globe, {
    width: () => 750,
    controls: () => controls,
    globeMaterial: () => material,
    renderer: () => renderer,
    lights: () => [],
    camera: () => camera,
    pointOfView({ lat, lng, altitude }) {
      camera.position.copy(globe.getCoords(lat, lng, altitude));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      controls.dispatchEvent({ type: 'change' });
    },
  });
  const controls = new three.EventDispatcher();
  let observers = 0,
    released = 0;
  const context = new Proxy(
    {
      measureText: () => ({ width: 60 }),
      createRadialGradient: () => ({ addColorStop() {} }),
    },
    { get: (target, key) => target[key] ?? (() => {}) }
  );
  const globals = {
    document: {
      createElement: () => ({ getContext: () => context }),
      addEventListener() {},
      removeEventListener() {},
    },
    Path2D: class {},
    ResizeObserver: class {
      observe() {
        observers++;
      }
      disconnect() {
        observers--;
      }
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  const texture = new three.Texture();
  const sdk = {
    ...three,
    TextureLoader: class {
      async loadAsync() {
        return texture;
      }
    },
  };
  createGlobe(
    {},
    {
      GlobeCtor: function () {
        return globe;
      },
      three: sdk,
      motion: false,
      style: 'atlas-stars',
      center: { lat: 28, lng: 101, altitude: 24.65 },
      fieldOfView: 5,
      labels: { mode: 'cities', cities: ['北京'], highlight: 'Beijing' },
    }
  );
  await globe.surfaceReady;
  assert.equal(camera.fov, 5);
  assert.equal(observers, 1);
  assert.equal(material.bumpMap, texture);
  material.bumpMap = null; // Simulate the SDK consuming its initially empty bumpImageUrl after a cache hit.
  material.onBeforeRender();
  assert.equal(material.bumpMap, texture);
  assert.equal(globe.getLayers().length, 0);
  const batch = scene.getObjectByName('MapDataFlow place names');
  assert.ok(batch);
  scene.onBeforeRender();
  assert.equal(batch.geometry.drawRange.count, 6);
  const { position } = batch.geometry.attributes;
  const version = position.version;
  scene.onBeforeRender();
  assert.equal(position.version, version);
  const meshMap = batch.material.uniforms.atlas.value;
  assert.ok(Math.max(meshMap.image.width, meshMap.image.height) <= 2048);
  for (const item of [batch.material, batch.geometry, meshMap, scene.background, texture]) {
    item.addEventListener('dispose', () => released++);
  }
  const copy = globe.getLabels();
  copy.cities.push('Shanghai');
  assert.deepEqual(globe.getLabels().cities, ['北京']);
  assert.throws(() => globe.setLabels({ mode: 'wrong' }), /mode/);
  assert.equal(scene.getObjectByName('MapDataFlow place names'), batch);
  globe.pointOfView({ lat: -28, lng: -79, altitude: 24.65 });
  scene.onBeforeRender();
  assert.equal(batch.geometry.drawRange.count, 0);
  globe.resetView();
  scene.onBeforeRender();
  assert.equal(batch.geometry.drawRange.count, 6);
  const layer = globe.addLayer({
    effect: 'points',
    data: [
      { type: 'Feature', properties: { value: 5 }, geometry: { type: 'Point', coordinates: [116, 40] } },
    ],
  });
  globe.setLabels({ mode: 'none' });
  assert.equal(scene.getObjectByName('MapDataFlow place names'), undefined);
  assert.equal(scene.onBeforeRender, before);
  assert.equal(released, 3);
  await globe.setStyle('atlas-light', { bumpScale: 0 });
  assert.equal(observers, 0);
  assert.equal(scene.background, null);
  assert.equal(released, 5);
  globe.setLabels({ mode: 'both', language: 'en' });
  assert.equal(globe.getLayer('points'), layer);
  assert.equal(globe.getLayers().length, 1);
  assert.equal(globe.getLabels().highlight, 'Beijing');
  globe.destroy();
  globe.destroy();
  assert.equal(scene.onBeforeRender, before);
  assert.equal(scene.getObjectByName('MapDataFlow place names'), undefined);
  assert.throws(() => globe.setLabels({ mode: 'cities' }), /destroyed/);
});
