import assert from 'node:assert/strict';
import test from 'node:test';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { getCapabilities, map } from '../src/index.mjs';
import { metricScale, unscaleMetric } from '../src/map/layers/effect-core.mjs';
import { surfaceDomain, surfaceMesh, pickSurface } from '../src/map/layers/surface-field.mjs';

const points = {
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: [0, 25, 100].map((value, i) => ({
    id: String(i),
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [103.8, 1.3] },
    properties: { __viz: { value, category: i ? 'A' : 'B', snapshot: i ? '20' : '08' } },
  })),
};

test('the eight map presets keep the chosen provider and are independent of the UI theme', async () => {
  const { MAP_STYLES, createMapStyle, COMPONENTS } = map;
  assert.deepEqual(MAP_STYLES, [
    'dark',
    'light',
    'minimal',
    'tech-blue',
    'black-gold',
    'solid',
    'satellite',
    'dots',
  ]);
  const catalog = (await getCapabilities()).map;
  assert.equal(Object.keys(COMPONENTS).length, 16);
  assert.deepEqual(new Set(Object.keys(catalog.effectLabels)), new Set(Object.keys(COMPONENTS)));
  for (const provider of ['maplibre', 'mapbox']) {
    assert.deepEqual(catalog.providers[provider].styles, MAP_STYLES);
    for (const theme of ['dark', 'light']) {
      assert.equal(
        createMapStyle({ style: theme }, { provider, theme: theme === 'dark' ? 'light' : 'dark' }),
        createMapStyle({}, { provider, theme })
      );
    }
    const backgrounds = new Set();
    for (const style of ['minimal', 'tech-blue', 'black-gold', 'solid']) {
      const value = createMapStyle({ style }, { provider });
      assert.deepEqual(validateStyleMin(value), []);
      backgrounds.add(value.layers[0].paint['background-color']);
      if (style === 'solid') {
        assert.deepEqual(value.sources, {});
        assert.deepEqual(
          value.layers.map((l) => l.type),
          ['background']
        );
      } else {
        assert.equal(value.sources.streets.url.startsWith('mapbox://'), provider === 'mapbox');
        assert.equal(value.glyphs.startsWith('mapbox://'), provider === 'mapbox');
        assert.ok(value.layers.some((l) => l.type === 'symbol'));
      }
      value.layers.length = 0;
      assert.ok(createMapStyle({ style }, { provider }).layers.length);
    }
    assert.equal(backgrounds.size, 4);
  }
  assert.equal(
    createMapStyle({ style: 'solid', backgroundColor: '#efefef' }).layers[0].paint['background-color'],
    '#efefef'
  );
  assert.equal(
    createMapStyle({ styleUrl: 'https://example.org/style.json' }),
    'https://example.org/style.json'
  );
  for (const bad of [
    { style: 'orbital' },
    { style: 'dark', styleUrl: 'https://example.org/a' },
    { style: 'minimal', type: 'imagery' },
    { style: 'satellite', type: 'vector' },
    { style: 'satellite', type: 'terrain' },
    { style: 'satellite', imagery: { url: 'https://example.org/tiles.json', attribution: 'Custom' } },
    { style: 'satellite', styleUrl: 'https://example.org/styles.json' },
    { style: 'dots', type: 'imagery' },
    { style: 'dots', backgroundColor: '#123456' },
    { style: 'tech-blue', backgroundColor: '#000000' },
    { style: 'solid', backgroundColor: 'x' },
  ]) {
    assert.throws(() => createMapStyle(bad));
  }
  assert.throws(() => createMapStyle({ style: 'minimal' }, { provider: 'amap' }));
});

test('satellite resolves to attributed imagery without a duplicate raster or vector basemap', () => {
  const config = map.normalizeBasemap({ style: 'satellite' });
  assert.deepEqual(config, { type: 'imagery', style: 'satellite' });
  assert.deepEqual(map.normalizeBasemap(config), config);
  const view = map.createMapStyle(config);
  assert.deepEqual(validateStyleMin(view), []);
  assert.deepEqual(
    view.layers.map((layer) => layer.type),
    ['background', 'raster']
  );
  const source = view.sources.satellite;
  assert.equal(source.type, 'raster');
  assert.deepEqual(source.tiles, [
    'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
  ]);
  assert.equal(source.tileSize, 256);
  assert.equal(source.maxzoom, 14);
  assert.match(source.attribution, /EOxCloudless.*Copernicus Sentinel data 2016.*CC BY 4.0/);
  assert.equal(map.createMapStyle(config, { provider: 'mapbox' }), 'mapbox://styles/mapbox/satellite-v9');
  assert.equal(
    map.createMapStyle({ type: 'imagery' }, { provider: 'mapbox' }),
    'mapbox://styles/mapbox/satellite-streets-v12'
  );
  assert.throws(() => map.createMapStyle({ type: 'imagery' }), /attributed tile source/);
  assert.throws(() => map.createMapStyle({ style: 'satellite' }, { provider: 'maptiler' }));
});

test('satellite loaders share one isolated protocol, retry only decode failures, and release the last map', async (t) => {
  const { bindBasemapResources } = await import('../src/shared/map-styles.mjs');
  const original = globalThis.createImageBitmap;
  t.after(() => {
    if (original === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = original;
  });
  globalThis.createImageBitmap = async () => {
    throw new DOMException('Invalid image', 'InvalidStateError');
  };
  const calls = [];
  let status = 200;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.cache]);
    return new Response('broken', { status });
  });
  const registrations = [];
  const sdk = {
    addProtocol: (id, fn) => registrations.push({ id, fn }),
    removeProtocol: (id) => registrations.push({ id }),
  };
  const make = () => {
    const view = {
      setTransformRequest(fn) {
        this.transform = fn;
      },
      once(event, fn) {
        assert.equal(event, 'remove');
        this.dispose = fn;
      },
    };
    bindBasemapResources(view, 'maplibre', { style: 'satellite' }, sdk);
    return view;
  };
  const one = make(),
    two = make();
  const url = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/6/18/29.jpg';
  assert.equal(registrations.length, 1);
  bindBasemapResources({}, 'mapbox', { style: 'satellite' }, sdk);
  assert.equal(registrations.length, 1);
  assert.equal(one.transform(url, 'Image').url, url);
  assert.equal(one.transform('https://example.org/2/3/3.jpg', 'Tile').url, 'https://example.org/2/3/3.jpg');
  const request = one.transform(url, 'Tile');
  assert.ok(request.url.startsWith(registrations[0].id + '://'));
  const load = registrations[0].fn;
  await assert.rejects(load(request, new AbortController()), { name: 'InvalidStateError' });
  assert.deepEqual(calls, [
    [url, 'default'],
    [url, 'reload'],
  ]);
  status = 403;
  await assert.rejects(load(request, new AbortController()), { status: 403 });
  assert.equal(calls.length, 3);
  await assert.rejects(load({ url: request.url + '?bad' }, new AbortController()), /Invalid satellite tile/);
  assert.equal(calls.length, 3);
  one.dispose();
  assert.equal(registrations.length, 1);
  two.dispose();
  assert.deepEqual(registrations[1], { id: registrations[0].id });
});

test('dot presets keep the chosen water source and isolate style overrides from data layers', async () => {
  const catalog = (await getCapabilities()).map.dots;
  assert.deepEqual(catalog.presets, map.DOT_PRESETS);
  assert.deepEqual(map.DOT_PRESETS, ['classic', 'pixel', 'white', 'glow']);
  assert.deepEqual(
    map.normalizeBasemap({ style: 'dots' }).dots,
    map.normalizeBasemap({ style: 'dots', dots: { preset: 'classic' } }).dots
  );
  for (const provider of ['maplibre', 'mapbox']) {
    for (const preset of map.DOT_PRESETS) {
      const config = map.normalizeBasemap({ style: 'dots', dots: { preset } }, { provider });
      assert.deepEqual(map.normalizeBasemap(config, { provider }), config);
      const style = map.createMapStyle(config, { provider });
      assert.deepEqual(validateStyleMin(style), []);
      assert.equal(style.sources.streets.url.startsWith('mapbox://'), provider === 'mapbox');
      assert.ok(!style.layers.some((l) => ['circle', 'symbol'].includes(l.type)));
      assert.equal(
        style.layers.find((l) => l['source-layer'] === 'water').paint['fill-color'],
        config.dots.backgroundColor
      );
      assert.equal(config.dots.shape, preset === 'pixel' ? 'square' : 'circle');
      if (preset === 'glow') {
        assert.ok(config.dots.glow > 0);
        config.dots.color[0] = '#000000';
        assert.notEqual(map.normalizeBasemap({ style: 'dots', dots: { preset } }).dots.color[0], '#000000');
      }
    }
  }
  for (const layout of catalog.layouts)
    for (const shape of catalog.shapes) {
      const custom = {
        shape,
        layout,
        color: ['#123456', '#abcdef'],
        backgroundColor: '#000011',
        size: 4.5,
        spacing: 9,
        opacity: 0.7,
        glow: 0.2,
      };
      const { dots } = map.normalizeBasemap({ style: 'dots', dots: custom });
      assert.deepEqual(dots, { ...custom, preset: 'classic', landColor: custom.backgroundColor });
      assert.notEqual(dots.color, custom.color);
    }
  assert.equal(map.normalizeBasemap({ style: 'dots', dots: { size: 14 } }).dots.spacing, 21);
});

test('dot style rejects unrelated, ambiguous and invalid settings', () => {
  for (const style of ['light', 'solid', 'satellite', undefined])
    assert.throws(() => map.normalizeBasemap({ style, dots: {} }), /dots/);
  for (const dots of [
    null,
    [],
    1,
    'white',
    { preset: 'unknown' },
    { preset: '__proto__' },
    { shape: 'star' },
    { layout: 'skew' },
    { size: 0 },
    { size: NaN },
    { size: Infinity },
    { size: true },
    { size: 33 },
    { spacing: 1 },
    { spacing: 2.5 },
    { spacing: 65 },
    { size: 8, spacing: 7 },
    { glow: true },
    { glow: -1 },
    { opacity: 1.1 },
    { landColor: 'red' },
    { backgroundColor: '#abc' },
    { color: [] },
    { color: ['#123456'] },
    { color: ['#123456', null] },
    { color: Array(9).fill('#ffffff') },
    { pointRadius: 5 },
    { data: [] },
    JSON.parse('{"__proto__":{}}'),
  ])
    assert.throws(() => map.createMapStyle({ style: 'dots', dots }), /dots/);
});

test('scatter shapes, size by area, categorical colors, clusters and snapshots use the original records', () => {
  const { prepareGlLayer, viewModel } = map;
  const layer = prepareGlLayer(points, {
    effect: 'points',
    colorBy: 'category',
    pointShape: 'diamond',
    pointRadius: 12,
    sizeBy: 'value',
    minRadius: 2,
    strokeWidth: 2,
    strokeColor: '#001122',
  });
  assert.deepEqual(
    layer.source.data.features.map((f) => f.properties.pointSize),
    [2, 7, 12]
  );
  assert.equal(layer.layers.find((l) => l.type === 'symbol').paint['icon-halo-color'], '#001122');
  assert.equal(layer.legend.colorScale.by, 'category');
  assert.deepEqual(viewModel.snapshotLabels(points.features), ['08', '20']);
  assert.equal(
    points.features.filter((f) => viewModel.matchesFeature(f, { snapshot: '20', category: 'A' })).length,
    2
  );
  const cluster = prepareGlLayer(points, { effect: 'cluster', clusterRadius: 70, clusterMaxZoom: 12 });
  assert.equal(cluster.source.clusterRadius, 70);
  assert.equal(cluster.source.clusterMaxZoom, 12);
  for (const spec of [
    { sizeBy: 'value', pointRadius: 3, minRadius: 4 },
    { pointShape: 'square', blendMode: 'additive' },
    { pointShape: 'invalid' },
    { strokeWidth: -1 },
    { clusterRadius: 4 },
  ]) {
    assert.throws(() => prepareGlLayer(points, { effect: 'points', ...spec }));
  }
  const lines = {
    ...points,
    features: points.features.map((f) => ({
      ...f,
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [3, 4],
        ],
      },
    })),
  };
  const styled = prepareGlLayer(lines, {
    effect: 'line',
    widthBy: 'value',
    minLineWidth: 2,
    lineWidth: 10,
    gradient: ['#0000ff', '#ff0000'],
  });
  assert.equal(styled.source.lineMetrics, true);
  assert.deepEqual(
    styled.source.data.features.map((f) => f.properties.width),
    [2, 4, 10]
  );
  assert.throws(() =>
    prepareGlLayer(lines, { effect: 'line', colorBy: 'category', gradient: ['#222222', '#333333'] })
  );
});

test('density mesh keeps its metric scale while filtering and picks the actual projected surface', () => {
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  for (const scale of ['linear', 'sqrt', 'log']) {
    for (const f of [0, 0.1, 0.4, 1])
      assert.ok(Math.abs(f - unscaleMetric(metricScale(f, scale), scale)) < 1e-12);
    const spec = { weight: 'value', maxHeight: 3500, resolution: 33, scale };
    const domain = surfaceDomain(points, spec);
    const mesh = surfaceMesh(domain, [0, 1, 2], spec);
    assert.ok(mesh.indices.length > 0 && mesh.indices.length % 3 === 0);
    assert.ok(mesh.vertices.every(Number.isFinite));
    const pick = pickSurface(mesh, identity, 1, 0, 0);
    assert.ok(Math.abs(pick.relativeIntensity - 1) < 1e-6);
    assert.ok(Math.abs(pick.height - 3500) < 1e-4);
    const filtered = surfaceMesh(domain, [1], spec, mesh.peak);
    assert.ok(Math.abs(pickSurface(filtered, identity, 1, 0, 0).relativeIntensity - 0.2) < 1e-6);
    assert.equal(pickSurface(mesh, identity, 1, 0.9, 0.9), null);
    assert.equal(surfaceMesh(domain, [], spec, mesh.peak).indices.length, 0);
  }
  const invalid = structuredClone(points);
  invalid.features[0].properties.__viz.value = -1;
  assert.throws(() => surfaceDomain(invalid, { weight: 'value' }), /nonnegative/);
});

test('zoom radius and fixed cross-year widths keep the gallery scales', () => {
  const layer = map.prepareGlLayer(points, {
    effect: 'heatmap',
    weight: 'count',
    heatRadiusStops: [
      [9, 12],
      [13, 22],
      [16, 32],
    ],
    heatOpacity: 0.8,
  });
  const heat = layer.layers.find((l) => l.type === 'heatmap').paint;
  assert.deepEqual(heat['heatmap-radius'], ['interpolate', ['linear'], ['zoom'], 9, 12, 13, 22, 16, 32]);
  assert.equal(heat['heatmap-opacity'], 0.8);
  for (const stops of [
    [],
    [[12, 17]],
    [
      [10, 10],
      [10, 20],
    ],
    [
      [5, 0],
      [10, 20],
    ],
    [
      [5, 1],
      [30, 10],
    ],
  ]) {
    assert.throws(() =>
      map.prepareGlLayer(points, { effect: 'heatmap', weight: 'count', heatRadiusStops: stops })
    );
  }
  const lines = {
    ...points,
    features: [...points.features, { id: 'none', properties: { __viz: { value: null } } }].map((f) => ({
      ...f,
      geometry: {
        type: 'LineString',
        coordinates: [
          [3, 4],
          [1, 2],
        ],
      },
    })),
  };
  const roads = map.prepareGlLayer(lines, {
    effect: 'line',
    widthBy: 'value',
    widthMaxValue: 50,
    lineWidth: 5,
    minLineWidth: 1,
    missingLineWidth: 0.6,
    lineOpacity: 0.8,
    lineGlow: false,
  });
  assert.deepEqual(
    roads.source.data.features.map((f) => f.properties.width),
    [1, 3, 5, 0.6]
  );
  assert.equal(roads.layers.filter((l) => l.type === 'line').length, 1);
  assert.equal(roads.layers.find((l) => l.type === 'line').paint['line-opacity'], 0.8);
});

test('default city symbols reuse an available sprite and leave custom sources alone', async () => {
  const { bindBasemapResources } = await import('../src/shared/map-styles.mjs');
  const handlers = new Map(),
    images = new Map([['circle_11', { data: { width: 15, height: 15 }, pixelRatio: 1 }]]);
  let sprite = 'https://example.org/sprites/';
  const target = {
    getStyle: () => ({ sprite }),
    getImage: (id) => images.get(id),
    hasImage: (id) => images.has(id),
    addImage: (id, data) => images.set(id, { data }),
    on: (key, fn) => handlers.set(key, fn),
    once: (key, fn) => handlers.set(key, fn),
    off: (key) => handlers.delete(key),
  };
  bindBasemapResources(target, 'mapbox');
  assert.equal(handlers.size, 0);
  bindBasemapResources(target);
  const missing = handlers.get('styleimagemissing');
  missing({ id: 'circle-11' });
  assert.equal(images.size, 1);
  sprite = 'https://tiles.openfreemap.org/sprites/test/style';
  missing({ id: 'unrelated' });
  assert.equal(images.size, 1);
  missing({ id: 'circle-11' });
  assert.equal(images.get('circle-11').data, images.get('circle_11').data);
  handlers.get('remove')();
  assert.ok(!handlers.has('styleimagemissing'));
});
