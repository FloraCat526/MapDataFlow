import assert from 'node:assert/strict';
import test from 'node:test';
import { createViz, createVizSwitcher } from '../src/map/index.mjs';

const data = (...ids) => ({
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: ids.map((id) => ({
    id,
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [100, 10] },
  })),
});
const media = { matches: true, addEventListener() {}, removeEventListener() {} };
globalThis.window = { matchMedia: () => media };
globalThis.document = { ...media, hidden: true };

class MapDouble {
  sources = new Map();
  layers = new Map();
  listeners = new Set();
  on(event, fn) {
    this.listeners.add(fn);
  }
  off(event, fn) {
    this.listeners.delete(fn);
  }
  isStyleLoaded() {
    return true;
  }
  isSourceLoaded() {
    return !this.pending;
  }
  addSource(id, definition) {
    const source = {
      ...definition,
      setData: (next) => {
        if (this.rejectData) throw Error('Rejected data');
        source.data = next;
      },
    };
    this.sources.set(id, source);
  }
  getSource(id) {
    return this.sources.get(id);
  }
  removeSource(id) {
    this.sources.delete(id);
  }
  addLayer(layer) {
    this.layers.set(layer.id, layer);
  }
  getLayer(id) {
    return structuredClone(this.layers.get(id));
  }
  removeLayer(id) {
    this.layers.delete(id);
  }
  setLayoutProperty() {}
  setPaintProperty(id, key, value) {
    if (this.rejectPaint) {
      this.rejectPaint = false;
      throw Error('Rejected paint');
    }
    this.layers.get(id).paint[key] = value;
  }
}

test('GL data, selection, theme and filter changes only commit after the SDK accepts them', () => {
  const map = new MapDouble();
  const layer = createViz(map, { effect: 'points', data: data('a', 'b') });
  const source = map.getSource(layer.inspect().id);
  layer.setFilter((row) => row.id === 'b');
  layer.setSelected(['b']);
  const previous = structuredClone(source.data);
  const initial = layer.inspect();
  map.rejectData = true;
  assert.throws(() => layer.setFilter(() => false), /Rejected data/);
  assert.throws(() => layer.setData(data('a')), /Rejected data/);
  assert.throws(() => layer.setSelected(['a']), /Rejected data/);
  map.rejectData = false;
  map.rejectPaint = true;
  assert.throws(() => layer.setTheme('light'), /Rejected paint/);
  assert.deepEqual(layer.inspect(), initial);
  assert.deepEqual(source.data, previous);
  assert.equal(layer.setData(data('a', 'b')), 1);
  assert.deepEqual(source.data, previous);
  layer.destroy();
});

test('failed radar initialization releases all resources and its reserved name', () => {
  const map = new MapDouble();
  const options = { effect: 'radar', id: 'r', data: data('a') };
  map.rejectData = true;
  assert.throws(() => createViz(map, options), /Rejected data/);
  assert.equal(map.sources.size + map.layers.size + map.listeners.size, 0);
  map.rejectData = false;
  createViz(map, options).destroy();
  assert.equal(map.sources.size + map.layers.size + map.listeners.size, 0);
});

for (const effect of ['pulse', 'radar', 'hexagon']) {
  test(effect + ' leaves reused source and layer IDs untouched after a style replacement', () => {
    const map = new MapDouble();
    const layer = createViz(map, { effect, data: data('a') });
    const sources = [...map.sources.keys()],
      layers = [...map.layers.keys()];
    for (const id of sources) map.addSource(id, { type: 'geojson', data: data('foreign') });
    for (const id of layers) map.addLayer({ id, type: 'background', paint: {} });
    layer.setFilter(() => false);
    layer.setData(data('new'));
    layer.setTheme('light');
    layer.destroy();
    for (const id of sources) assert.deepEqual(map.getSource(id)?.data, data('foreign'));
    for (const id of layers) assert.deepEqual(map.getLayer(id), { id, type: 'background', paint: {} });
    assert.equal(map.listeners.size, 0);
  });
}

test('timed-out and superseded candidates never replace the active layer or leak listeners', async () => {
  const map = new MapDouble();
  const switcher = createVizSwitcher(map, data('a'), { timeoutMs: 20 });
  const first = await switcher.show({ effect: 'points' });
  map.pending = true;
  const superseded = switcher.show({ effect: 'cluster' });
  await assert.rejects(switcher.show({ effect: 'points' }), /did not become ready/);
  assert.equal(await superseded, null);
  assert.equal(switcher.active, first);
  assert.equal(map.sources.size, 1);
  const interrupted = switcher.show({ effect: 'cluster' });
  switcher.destroy();
  assert.equal(await interrupted, null);
  assert.equal(map.sources.size + map.layers.size + map.listeners.size, 0);
});
