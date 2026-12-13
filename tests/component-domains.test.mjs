import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { COMPONENTS, map, globe, scene, getCapabilities } from '../src/index.mjs';

test('the domain registries agree with the Python generators and keep flight scoped', () => {
  const supported = JSON.parse(
    execFileSync(
      'python3',
      [
        '-c',
        [
          'import json',
          'from mapdataflow.map.page import MAP_EFFECTS',
          'from mapdataflow.globe.inputs import GLOBE_EFFECTS',
          'print(json.dumps(dict(map=MAP_EFFECTS, globe=GLOBE_EFFECTS)))',
        ].join('\n'),
      ],
      { cwd: new URL('../scripts/', import.meta.url), encoding: 'utf8' }
    )
  );

  assert.deepEqual(Object.keys(COMPONENTS), ['map', 'globe', 'scene']);
  assert.equal(COMPONENTS.map, map.COMPONENTS);
  assert.equal(COMPONENTS.globe, globe.COMPONENTS);
  assert.equal(COMPONENTS.scene, scene.COMPONENTS);
  assert.equal(COMPONENTS.map.flight, map.FlightViz);
  assert.equal(COMPONENTS.globe.flight, globe.FlightViz);
  assert.deepEqual(COMPONENTS.scene, {
    itinerary: scene.ItineraryViz,
    story: scene.StoryViz,
    narrative: scene.NarrativeViz,
  });
  for (const [domain, effects] of Object.entries(supported)) {
    assert.deepEqual(Object.keys(COMPONENTS[domain]).sort(), effects.sort());
  }
  assert.ok(Object.isFrozen(COMPONENTS));
  for (const registry of Object.values(COMPONENTS)) {
    assert.ok(Object.isFrozen(registry));
    for (const Type of Object.values(registry)) assert.equal(typeof Type, 'function');
  }
});

test('catalog entries refer to real components and preserve class names', async () => {
  const catalog = await getCapabilities();
  for (const [domain, registry] of Object.entries(COMPONENTS)) {
    const names = Object.values(catalog[domain].providers).flatMap((entry) => entry.effects);
    assert.deepEqual(new Set(names), new Set(Object.keys(registry)));
  }
});

test('the globe API and provider list expose exactly nine named effects in display order', async () => {
  const labels = {
    points: '散点图',
    bubble: '气泡图',
    pulse: '呼吸点',
    flight: '飞线图',
    column: '热力柱',
    heatmap: '热力图',
    'heat-surface': '三维起伏热力图',
    hexagon: '蜂窝热力柱',
    choropleth: '区域设色',
  };
  const { effects, effectLabels } = (await getCapabilities()).globe.providers['globe.gl'];
  assert.deepEqual(effectLabels, labels);
  assert.deepEqual(effects, Object.keys(labels));
  assert.deepEqual(Object.keys(globe.COMPONENTS), effects);
  assert.deepEqual(
    Object.keys(globe)
      .filter((k) => /^[A-Z].*Viz$/.test(k))
      .sort(),
    Object.values(globe.COMPONENTS)
      .map((Type) => Type.name)
      .sort()
  );
  for (const effect of effects) assert.equal(globe.COMPONENTS[effect].effect, effect);
  assert.notEqual(globe.HexagonViz, map.HexagonViz);
});

test('a provider cannot be silently ignored inside a layer spec', async () => {
  const spec = { effect: 'points', provider: 'amap' };
  assert.throws(() => map.createViz({}, { effect: 'points', spec, data: {} }), /provider/);
  await assert.rejects(map.createVizSwitcher({}, {}).show(spec), /provider/);
});

test('npm and source expose the same domain-scoped factories and named classes', async () => {
  const root = await import('@floracat/geo-data-viz');
  assert.equal(root.COMPONENTS, COMPONENTS);
  assert.notEqual(map.FlightViz, globe.FlightViz);
  for (const [name, domain] of Object.entries({ map, globe, scene })) {
    const entry = await import('@floracat/geo-data-viz/' + name);
    assert.equal(entry, domain);
    assert.equal(typeof entry.createViz, 'function');
    assert.throws(() => entry.createViz({}, { effect: 'constructor' }), /unknown/i);
    for (const [effect, Type] of Object.entries(entry.COMPONENTS)) {
      const className =
        effect
          .split('-')
          .map((part) => part[0].toUpperCase() + part.slice(1))
          .join('') + 'Viz';
      assert.equal(Type.name, className);
      assert.equal(entry[className], Type);
    }
  }
});

test('dense fill outlines respond to zoom without affecting other maps', () => {
  const data = {
    type: 'FeatureCollection',
    metadata: { dataCrs: 'wgs84' },
    features: [
      {
        type: 'Feature',
        id: 'a',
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
        properties: { __viz: { value: 1, label: 'Grid' } },
      },
    ],
  };
  const outline = (options) =>
    map
      .prepareGlLayer(data, { effect: 'fill', colorBy: 'value', ...options })
      .layers.find((layer) => layer.type === 'line').paint;
  const adaptive = outline({ outlineMode: 'adaptive' });
  assert.equal(adaptive['line-opacity'], 0.45);
  assert.deepEqual(adaptive['line-width'], ['interpolate', ['linear'], ['zoom'], 9, 0.12, 12, 0.4, 15, 0.8]);
  assert.equal(outline({})['line-width'], 0.7);
  assert.throws(() => outline({ outlineMode: 'custom' }), /outlineMode/);
});
