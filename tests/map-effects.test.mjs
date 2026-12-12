import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createViz } from '../src/map/index.mjs';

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
  setPaintProperty() {}
  setLayoutProperty() {}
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
