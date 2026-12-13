import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createViz, createVizSwitcher } from '../src/map/index.mjs';

class MapDouble {
  sources = new Map();
  layers = new Map();
  isStyleLoaded() {
    return true;
  }
  addControl(overlay) {
    this.overlay = overlay;
  }
  removeControl() {
    this.overlay = undefined;
  }
  addSource(id, props) {
    this.sources.set(id, {
      ...props,
      setData(data) {
        this.data = data;
      },
    });
  }
  removeSource(id) {
    this.sources.delete(id);
  }
  getSource(id) {
    return this.sources.get(id);
  }
  addLayer(props) {
    this.layers.set(props.id, props);
  }
  removeLayer(id) {
    this.layers.delete(id);
  }
  getLayer(id) {
    return this.layers.get(id);
  }
  setPaintProperty(id, prop, value) {
    this.layers.get(id).paint[prop] = value;
  }
  setLayoutProperty(id, prop, value) {
    (this.layers.get(id).layout ??= {})[prop] = value;
  }
  on() {}
  off() {}
}

class LayerDouble {
  constructor(props) {
    this.props = props;
  }
  setProps(props) {
    this.props = props;
  }
}
const deck = {
  MapboxOverlay: LayerDouble,
  PathLayer: LayerDouble,
  TripsLayer: LayerDouble,
  ScatterplotLayer: LayerDouble,
};
const media = { matches: true, addEventListener() {}, removeEventListener() {} };
globalThis.window = { matchMedia: () => media };
globalThis.document = { ...media, hidden: true };

const points = {
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: Array.from({ length: 8 }, (_, i) => ({
    type: 'Feature',
    id: String(i),
    properties: {},
    geometry: { type: 'Point', coordinates: [103.8 + i * 0.0001, 1.3] },
  })),
};
const routes = points.features.map((row) => ({
  id: row.id,
  source: row.geometry.coordinates,
  target: [120, 15],
}));

for (const effect of ['flight', 'pulse', 'radar', 'hexagon']) {
  test(effect + ' evaluates each record once and retains the last valid filter and data', () => {
    const map = new MapDouble();
    const data = effect === 'flight' ? routes : points;
    const viz = createViz(map, { effect, data, spec: effect === 'flight' ? { deck } : {} });
    let calls = 0;
    const predicate = (item) => {
      calls++;
      if (item.id === 'bad') throw Error('Invalid row');
      return Number(item.id) % 2 === 0;
    };
    assert.equal(viz.setFilter(predicate), 4);
    assert.equal(calls, 8);
    assert.equal(viz.setData(data), 4);
    assert.equal(calls, 16);
    const last = viz.inspect();
    const previous = [...map.sources.values()].map((source) => source.data);
    assert.throws(
      () =>
        viz.setFilter(() => {
          throw Error('Failed filter');
        }),
      /Failed filter/
    );
    const invalid = structuredClone(data);
    (invalid.features ?? invalid)[1].id = 'bad';
    assert.throws(() => viz.setData(invalid), /Invalid row/);
    assert.deepEqual(viz.inspect(), last);
    assert.deepEqual(
      [...map.sources.values()].map((source) => source.data),
      previous
    );
    assert.equal(viz.setFilter(), 8);
    assert.equal(viz.setFilter(predicate), 4);
    viz.destroy();
    assert.equal(map.sources.size, 0);
    assert.equal(map.layers.size, 0);
  });
}

test('flight bounds follow rendered geodesics in one world copy and picking preserves raw coordinates', () => {
  const map = new MapDouble();
  const data = [
    { id: 'east', source: [170, 40], target: [-170, 40] },
    { id: 'west', source: [-175, 20], target: [175, 20] },
  ];
  let picked;
  const viz = createViz(map, {
    effect: 'flight',
    data,
    spec: { deck },
    onPick: ({ items }) => {
      picked = items[0];
    },
  });
  const bounds = viz.inspect().bounds;
  const [[west, south], [east, north]] = bounds;
  assert.ok(Math.abs(east - west - 20) < 1e-8);
  assert.ok(north > 40 && Math.abs(south - 20) < 1e-8);
  const paths = map.overlay.props.layers[1].props;
  for (const row of paths.data) {
    for (const [lng, lat] of row.path) assert.ok(west <= lng && lng <= east && south <= lat && lat <= north);
    assert.deepEqual(row.source, row.path[0].slice(0, 2));
    assert.deepEqual(row.target, row.path.at(-1).slice(0, 2));
  }
  paths.onClick({ object: paths.data[1] });
  assert.deepEqual(picked, data[1]);
  assert.equal(
    viz.setFilter(() => false),
    0
  );
  assert.equal(viz.inspect().bounds, null);
  viz.destroy();
});

test('the flight gallery can read its initial extent and count directly from the public component', () => {
  const input = JSON.parse(readFileSync(new URL('../examples/data/flights.json', import.meta.url)));
  const data = input.routes.map((r) => ({
    id: r.id,
    source: input.origin.position,
    target: r.airport.position,
    region: r.region,
  }));
  const viz = createViz(new MapDouble(), { effect: 'flight', data, spec: { deck } });
  const { count, bounds } = viz.inspect();
  assert.equal(count, data.length);
  assert.ok(bounds[1][0] - bounds[0][0] < 180);
  const n = viz.setFilter((row) => row.region === 'Asia');
  assert.equal(n, data.filter((row) => row.region === 'Asia').length);
  assert.equal(viz.inspect().count, n);
  viz.destroy();
});

test('failed radar range and hexagon domain validation preserve rendered data', () => {
  for (const effect of ['radar', 'hexagon']) {
    const map = new MapDouble();
    const data = { ...points, features: points.features.slice(0, 1) };
    const viz = createViz(map, { effect, data, spec: effect === 'hexagon' ? { heightScale: 1e308 } : {} });
    const last = viz.inspect();
    const invalid = structuredClone(points);
    if (effect === 'radar') invalid.features[0].geometry.coordinates = [179.99999, 20];
    assert.throws(() => viz.setData(invalid), /range crosses|height overflow/);
    assert.deepEqual(viz.inspect(), last);
    viz.destroy();
  }
});

const measuredPoints = {
  ...points,
  features: points.features
    .slice(0, 3)
    .map((f, i) => ({ ...f, properties: { amount: [0, 10, 20][i], __viz: { value: [0, 10, 20][i] } } })),
};
const pathData = {
  ...points,
  features: [
    {
      type: 'Feature',
      id: 'a',
      geometry: {
        type: 'LineString',
        coordinates: [
          [103, 1],
          [104, 2],
          [108, 4],
        ],
      },
      properties: { timestamps: [1000, 2000, 10000] },
    },
  ],
};

test('column preserves positions, grid aggregates first and filtered means retain an honest domain', () => {
  const map = new MapDouble();
  for (const provider of ['maplibre', 'mapbox']) {
    const viz = createViz(map, {
      provider,
      effect: 'column',
      data: measuredPoints,
      id: 'columns',
      spec: { sides: 6, heightScale: 3, scale: 'sqrt', radiusMeters: 16 },
    });
    assert.equal(viz.inspect().cells, 3);
    assert.equal(viz.inspect().maximum, 20);
    const polys = map.getSource('columns').data.features;
    assert.equal(polys[0].geometry.coordinates[0].length, 7);
    assert.equal(polys[0].properties.value, 0);
    assert.match(JSON.stringify(map.getLayer('columns-3d').paint['fill-extrusion-height']), /sqrt/);
    viz.setFilter((f) => f.id === '1');
    assert.equal(viz.inspect().maximum, 20);
    assert.equal(map.getSource('columns').data.features[0].properties.value, 10);
    const bad = structuredClone(measuredPoints);
    bad.features[0].properties.__viz.value = -2;
    assert.throws(() => viz.setData(bad), /nonnegative/);
    assert.equal(viz.inspect().count, 1);
    viz.destroy();
    for (const shape of ['grid', 'hexagon']) {
      const bins = createViz(map, {
        provider,
        effect: shape,
        id: 'bins',
        data: measuredPoints,
        spec: { aggregation: 'mean', valueField: 'amount', scale: 'log', cellSize: 500 },
      });
      const first = () => map.getSource('bins').data.features[0];
      assert.equal(first().geometry.coordinates[0].length, shape === 'grid' ? 5 : 7);
      assert.equal(first().properties.value, 10);
      assert.equal(bins.inspect().maximum, 20);
      bins.setFilter((f) => f.id === '2');
      assert.equal(first().properties.value, 20);
      assert.equal(bins.inspect().maximum, 20);
      bins.setMode('3d');
      assert.equal(map.getLayer('bins-3d').layout.visibility, 'visible');
      assert.throws(() => bins.setCellSize(1));
      assert.equal(bins.inspect().cellSize, 500);
      bins.setCellSize(1000);
      assert.equal(bins.inspect().count, 1);
      bins.destroy();
    }
    assert.equal(map.layers.size + map.sources.size, 0);
  }
});

test('flow uses line progress, track uses real time and keeps its last valid path on failed updates', async () => {
  const map = new MapDouble(),
    switcher = createVizSwitcher(map, pathData);
  const flow = await switcher.show({ effect: 'flow', theme: 'light', trailLength: 1 });
  assert.ok(map.getSource(flow.inspect().id).lineMetrics);
  assert.match(
    JSON.stringify(map.getLayer(flow.inspect().id + '-head').paint['line-gradient']),
    /line-progress/
  );
  const viz = await switcher.show({ effect: 'track', theme: 'dark', loop: false });
  assert.equal(flow.inspect().destroyed, true);
  assert.equal(viz.inspect().paused, true);
  const getHeads = () => map.getSource(viz.inspect().id + '-head').data.features;
  viz.seek(1 / 9);
  assert.deepEqual(getHeads()[0].geometry.coordinates, [104, 2]);
  viz.seek(5 / 9);
  assert.deepEqual(getHeads()[0].geometry.coordinates, [106, 3]);
  assert.equal(viz.inspect().time, 6000);
  viz.seek(1);
  assert.equal(viz.inspect().progress, 1);
  const bad = structuredClone(pathData);
  bad.features[0].properties.timestamps = [1, 2, 2];
  assert.throws(() => viz.setData(bad), /increase/);
  assert.throws(() => viz.seek(-0.3), /progress/);
  assert.equal(viz.inspect().time, 10000);
  assert.equal(
    viz.setFilter(() => false),
    0
  );
  assert.deepEqual(getHeads(), []);
  switcher.destroy();
  assert.equal(map.layers.size + map.sources.size, 0);
});

test('track groups observations by entity, sorts them and breaks across missing intervals', () => {
  const data = structuredClone(points);
  for (const [i, f] of data.features.entries())
    f.properties = { bus: i % 2, at: [0, 3000, 1000, 0, 15000, 1000, 16000, 2000][i] };
  const map = new MapDouble();
  const track = createViz(map, {
    data,
    effect: 'track',
    spec: { trackField: 'bus', timeField: 'at', maxGap: 3100 },
  });
  assert.equal(track.inspect().segments, 3);
  track.seek(0.5);
  assert.equal(map.getSource(track.inspect().id + '-head').data.features.length, 0);
  track.setFilter((f) => f.id !== '5');
  const lines = map.getSource(track.inspect().id).data.features;
  assert.equal(lines.length, 3);
  assert.ok(lines.every((f) => f.geometry.coordinates.length === 2));
  track.destroy();
});

test('flight width is normalized before filtering and pulse limits are checked', () => {
  const map = new MapDouble();
  const flight = createViz(map, {
    effect: 'flight',
    data: routes.slice(0, 2).map((r, i) => ({ ...r, traffic: i ? 50 : 0 })),
    spec: { deck, widthField: 'traffic', lineWidth: 8, minLineWidth: 2, trailLength: 0.5, duration: 3500 },
  });
  const trail = map.overlay.props.layers.find((l) => l.props.getTimestamps);
  assert.deepEqual([...new Set(trail.props.data.map((r) => trail.props.getWidth(r)))], [2, 8]);
  assert.equal(
    flight.setFilter((r) => r.traffic === 0),
    1
  );
  const reduced = map.overlay.props.layers.find((l) => l.props.getTimestamps);
  assert.ok(reduced.props.data.every((r) => reduced.props.getWidth(r) === 2));
  flight.destroy();
  assert.throws(() => createViz(map, { effect: 'pulse', data: points, spec: { radius: 0 } }), /radius/);
  assert.throws(
    () => createViz(map, { effect: 'flight', data: routes, spec: { deck, trailLength: 2 } }),
    /trailLength/
  );
});
