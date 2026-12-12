import assert from 'node:assert/strict';
import test from 'node:test';
import { HexagonViz, PointsViz, createVizSwitcher } from '../src/map/index.mjs';

class MapStyle {
  loaded = true;
  sources = new Map();
  layers = new Map();
  events = new Map();

  isStyleLoaded() {
    return this.loaded;
  }
  isSourceLoaded() {
    return true;
  }
  getSource(id) {
    return this.sources.get(id);
  }
  // Mapbox returns a serialized copy. Use the same behavior in this double.
  getLayer(id) {
    return structuredClone(this.layers.get(id));
  }
  addSource(id, definition) {
    assert.ok(!this.sources.has(id));
    this.sources.set(id, {
      ...definition,
      setData(data) {
        this.data = data;
      },
    });
  }
  addLayer(layer) {
    assert.ok(!this.layers.has(layer.id));
    this.layers.set(layer.id, structuredClone(layer));
  }
  setPaintProperty(id, key, value) {
    this.layers.get(id).paint[key] = value;
  }
  setLayoutProperty(id, key, value) {
    const layer = this.layers.get(id);
    layer.layout ??= {};
    layer.layout[key] = value;
  }
  removeSource(id) {
    assert.ok(this.sources.delete(id));
  }
  removeLayer(id) {
    assert.ok(this.layers.delete(id));
  }
  on(event, handler) {
    if (!this.events.has(event)) this.events.set(event, new Set());
    this.events.get(event).add(handler);
  }
  off(event, handler) {
    this.events.get(event)?.delete(handler);
  }
  emit(event) {
    for (const handler of this.events.get(event) ?? []) handler();
  }
  replaceStyle({ sources = [], layers = [] } = {}) {
    this.sources.clear();
    this.layers.clear();
    for (const [id, source] of sources) this.addSource(id, source);
    for (const layer of layers) this.addLayer(layer);
    this.loaded = true;
    this.emit('style.load');
  }
}

const data = (...ids) => ({
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: ids.map((id, index) => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [10 + index, 20] },
    properties: { __viz: { label: id } },
  })),
});
const nativeSource = (id) => ({ type: 'geojson', data: data(id) });

test('default IDs isolate two native mounts even while the style loads', async () => {
  const map = new MapStyle();
  map.loaded = false;
  const first = new PointsViz(map, { data: data('one') });
  const second = new PointsViz(map, { data: data('two') });
  map.replaceStyle();
  assert.deepEqual(await Promise.all([first.ready, second.ready]), [true, true]);
  assert.notEqual(first.inspect().id, second.inspect().id);
  assert.equal(map.getSource(first.inspect().id).data.features[0].id, 'one');
  assert.equal(map.getSource(second.inspect().id).data.features[0].id, 'two');
  second.destroy();
  assert.ok(first.inspect().registered);
  first.destroy();
  assert.equal(map.sources.size, 0);
  assert.equal(map.layers.size, 0);
});

test('explicit native IDs reject SDK collisions and pending component collisions', async () => {
  const map = new MapStyle();
  map.addSource('external', nativeSource('foreign'));
  map.addLayer({ id: 'reserved-points', type: 'background', paint: {} });
  assert.throws(() => new PointsViz(map, { id: 'external', data: data('one') }), /source external/);
  assert.throws(() => new PointsViz(map, { id: 'reserved', data: data('one') }), /layer reserved-points/);
  assert.equal(map.sources.size, 1);
  assert.equal(map.layers.size, 1);

  map.loaded = false;
  const first = new PointsViz(map, { id: 'pending', data: data('one') });
  assert.throws(() => new PointsViz(map, { id: 'pending', data: data('two') }), /source pending/);
  first.destroy();
  assert.equal(await first.ready, false);
  const next = new PointsViz(map, { id: 'pending', data: data('two') });
  map.replaceStyle();
  assert.equal(await next.ready, true);
  next.destroy();
});

test('default IDs skip SDK source and layer conflicts', async () => {
  const map = new MapStyle();
  map.addSource('geo-points', nativeSource('foreign'));
  map.addLayer({ id: 'geo-points-2-points', type: 'background', paint: {} });
  const layer = new PointsViz(map, { data: data('one') });
  assert.equal(await layer.ready, true);
  assert.equal(layer.inspect().id, 'geo-points-3');
  layer.destroy();
  assert.ok(map.getSource('geo-points'));
  assert.ok(map.getLayer('geo-points-2-points'));
});

test('style reload remounts owned data and preserves filters, selection and theme', async () => {
  const map = new MapStyle();
  const layer = new PointsViz(map, { provider: 'mapbox', data: data('one', 'two') });
  assert.equal(await layer.ready, true);
  layer.setFilter((record) => record.id === 'one');
  layer.setSelected(['one']);
  const id = layer.inspect().id;
  const source = map.getSource(id);
  map.replaceStyle();
  layer.setTheme('light');
  assert.ok(layer.inspect().registered);
  assert.notEqual(map.getSource(id), source);
  assert.deepEqual(
    map.getSource(id).data.features.map((feature) => feature.id),
    ['one']
  );
  assert.equal(map.getSource(id).data.features[0].properties.selected, true);
  assert.equal(map.getLayer(id + '-points').paint['circle-stroke-color'], '#0f172a');
  layer.destroy();
});

test('a replacement style adopting an old ID keeps its own source and layer', async () => {
  const map = new MapStyle();
  const errors = [];
  const layer = new PointsViz(map, {
    id: 'points',
    data: data('one'),
    onError: (error) => errors.push(error.message),
  });
  assert.equal(await layer.ready, true);
  const foreignLayer = {
    id: 'points-points',
    type: 'circle',
    source: 'points',
    paint: { 'circle-radius': 20 },
  };
  map.replaceStyle({ sources: [['points', nativeSource('foreign')]], layers: [foreignLayer] });
  assert.match(errors[0], /source points/);
  assert.ok(!layer.inspect().registered);
  layer.setData(data('two'));
  layer.setTheme('light');
  layer.destroy();
  assert.equal(map.getSource('points').data.features[0].id, 'foreign');
  assert.deepEqual(map.getLayer('points-points'), foreignLayer);
});

test('switcher retains the active visualization if its candidate has an ID conflict', async () => {
  const map = new MapStyle();
  const switcher = createVizSwitcher(map, data('one'), { prefix: 'preview' });
  const first = await switcher.show({ effect: 'points' });
  map.addLayer({ id: 'preview-2-clusters', type: 'background', paint: {} });
  await assert.rejects(switcher.show({ effect: 'cluster' }), /preview-2-clusters/);
  assert.equal(switcher.active, first);
  assert.ok(first.inspect().registered);
  const next = await switcher.show({ effect: 'cluster' });
  assert.equal(switcher.active, next);
  assert.ok(next.inspect().registered);
  assert.ok(first.inspect().destroyed);
  switcher.destroy();
  assert.equal(map.layers.size, 1);
  assert.ok(map.getLayer('preview-2-clusters'));
});

test('public MapLibre special components have distinct default IDs', () => {
  const map = new MapStyle();
  const first = new HexagonViz(map, { data: data('one') });
  const second = new HexagonViz(map, { data: data('two') });
  assert.notEqual(first.inspect().id, second.inspect().id);
  assert.throws(() => new HexagonViz(map, { id: first.inspect().id, data: data('three') }), /ID conflict/);
  second.destroy();
  assert.ok(map.getSource(first.inspect().id));
  first.destroy();
});
