import assert from 'node:assert/strict';
import test from 'node:test';
import {mountNativeLayer} from '../assets/renderers/native.mjs';
import {createProviderMap} from '../assets/providers/browser.mjs';

const points = {
  type: 'FeatureCollection',
  metadata: {dataCrs: 'wgs84'},
  features: ['one', 'two'].map((id, index) => ({
    type: 'Feature', id,
    geometry: {type: 'Point', coordinates: [103 + index, 1]},
    properties: {__viz: {value: index, category: id}},
  })),
};

test('Google data features keep zero, colors and pick identity across filters', async () => {
  let overlay;
  class Data {
    constructor() {overlay = this;}
    setMap(map) {this.map = map;}
    addGeoJson(value) {this.rows = value.features.map(f => ({getId: () => f.id}));}
    addListener(event, handler) {
      this[event] = handler;
      return {remove: () => delete this[event]};
    }
    setStyle(style) {this.style = style;}
  }
  const picks = [];
  const layer = mountNativeLayer({
    provider: 'google', SDK: {Data, SymbolPath: {CIRCLE: 0}}, map: {}, data: points,
    spec: {effect: 'point-color', pointRadius: 7, unit: 'visits'}, onPick: event => picks.push(event),
  });
  assert.equal(await layer.ready, true);
  const [first, second] = overlay.rows;
  const color = overlay.style(first).icon.fillColor;
  assert.equal(overlay.style(first).icon.scale, 7);
  assert.notEqual(color, overlay.style(second).icon.fillColor);
  assert.equal(layer.setFilter(f => f.id === 'one'), 1);
  assert.equal(overlay.style(first).icon.fillColor, color);
  assert.equal(overlay.style(second).visible, false);
  overlay.click({feature: second});
  overlay.click({feature: first});
  assert.equal(picks.length, 1);
  assert.equal(picks[0].items[0], points.features[0]);
  layer.destroy();
  assert.equal(overlay.map, null);
  assert.equal(overlay.click, undefined);
});

test('Tencent polygons use lat/lng, keep inner rings and map multipart picks to one record', () => {
  const ring = [[103, 1], [104, 1], [104, 2], [103, 1]];
  const hole = [[103.4, 1.1], [103.8, 1.1], [103.8, 1.2], [103.4, 1.1]];
  const data = {...points, features: [{...points.features[0], geometry: {
    type: 'MultiPolygon', coordinates: [[ring, hole], [ring]],
  }}]};
  let overlay, picked;
  const SDK = {
    LatLng: class {constructor(lat, lng) {Object.assign(this, {lat, lng});}},
    PolygonStyle: class {},
    MultiPolygon: class {
      constructor(options) {overlay = this; Object.assign(this, options);}
      setMap(map) {this.map = map;}
      on(event, fn) {this[event] = fn;}
      off(event) {delete this[event];}
      setGeometries(geometries) {this.geometries = geometries;}
    },
  };
  const layer = mountNativeLayer({provider: 'tencent', SDK, map: {}, data,
    spec: {effect: 'fill', colorBy: 'constant'}, onPick: e => {picked = e.items[0];}});
  const [first, second] = overlay.geometries;
  assert.equal(first.paths.length, 2);
  assert.equal(first.paths[0][0].lat, 1);
  assert.equal(first.paths[0][0].lng, 103);
  overlay.click({geometry: second});
  assert.equal(picked, data.features[0]);
  assert.equal(layer.setFilter(() => false), 0);
  assert.deepEqual(overlay.geometries, []);
  assert.equal(layer.setFilter(() => true), 1);
  assert.equal(overlay.geometries.length, 2);
  layer.destroy();
  assert.equal(overlay.map, null);
  assert.equal(overlay.click, undefined);
});

test('Baidu and AMap line overlays clean up a partial mount and hide vendor errors', () => {
  const data = {...points, features: points.features.map(f => ({...f, geometry: {
    type: 'LineString', coordinates: [[103, 1], [104, 2]],
  }}))};
  let active = 0;
  class Polyline {
    constructor() {if (active) throw Error('mock key in SDK error');}
    addEventListener() {}
    removeEventListener() {}
    on() {}
    off() {}
  }
  const map = {
    add() {active++;}, remove() {active--;},
    addOverlay() {active++;}, removeOverlay() {active--;},
  };
  const SDK = {Point: class {}, LngLat: class {}, Polyline};
  for (const provider of ['baidu', 'amap']) {
    assert.throws(() => mountNativeLayer({provider, SDK, map, data, spec: {effect: 'line'}}),
      {message: 'Provider layer creation failed. Check SDK compatibility and geometry.'});
    assert.equal(active, 0);
  }
});

test('heat is count-only, delegates to the official extension and disposes its view', () => {
  let removed = false;
  const extension = {
    View: class {addLayer() {} destroy() {removed = true;}},
    HeatmapLayer: class {setData() {} setOptions() {}},
  };
  const options = {provider: 'baidu', SDK: {}, map: {}, extension, data: points};
  const spec = {effect: 'heatmap', weight: 'count'};
  assert.throws(() => mountNativeLayer({...options, spec: {...spec, weight: 'value'}}), /count only/);
  assert.throws(() => mountNativeLayer({...options, spec, provider: 'google'}), /Unsupported heatmap/);
  const layer = mountNativeLayer({...options, spec});
  assert.equal(layer.inspect().rendererOwner, 'provider-official-extension');
  assert.equal(layer.setFilter(f => f.id === 'two'), 1);
  layer.destroy();
  assert.ok(removed);
});

test('browser creation binds one SDK key, fits coordinates and cleans the host on failure', async t => {
  const urls = [];
  const host = {children: new Set(), appendChild(node) {this.children.add(node);}};
  globalThis.document = {
    createElement: () => ({style: {}, remove() {host.children.delete(this);}}),
    head: {appendChild(script) {
      const url = new URL(script.src);
      urls.push(url);
      globalThis.AMap = {Map: class {
        constructor(container, options) {this.options = options;}
        on(event, callback) {assert.equal(event, 'complete'); queueMicrotask(callback);}
        off() {}
        destroy() {this.dead = true;}
      }};
      globalThis[url.searchParams.get('callback')]();
    }},
  };
  t.after(() => {
    delete globalThis.AMap;
    delete globalThis.document;
    delete globalThis._AMapSecurityConfig;
    for (const url of urls) delete globalThis[url.searchParams.get('callback')];
  });
  const config = {key: 'fake-test-key', showOversea: true, serviceHost: 'https://example.test/_AMapService'};
  const options = {provider: 'amap', config, data: points, effect: 'points'};
  const handle = await createProviderMap(host, options);
  assert.equal(urls[0].hostname, 'webapi.amap.com');
  assert.equal(handle.map.options.showOversea, true);
  assert.ok(Math.abs(handle.map.options.center[0] - 103.5) < 1e-9);
  assert.ok(Math.abs(handle.map.options.center[1] - 1) < 1e-9);
  assert.equal(globalThis._AMapSecurityConfig.serviceHost, config.serviceHost);
  await assert.rejects(createProviderMap(host, {...options, config: {key: 'other'}}), /Map unavailable/);
  assert.equal(urls.length, 1);
  assert.equal(host.children.size, 1);
  handle.destroy();
  assert.ok(handle.map.dead);
  assert.equal(host.children.size, 0);
});

test('the public facade keeps original features when AMap data is projected and remounted', async () => {
  const {createViz} = await import('../assets/components/map/index.mjs');
  const mounted = new Set();
  const map = {add: shape => mounted.add(shape), remove: shape => mounted.delete(shape)};
  const SDK = {
    LngLat: class {constructor(lng, lat) {Object.assign(this, {lng, lat});}},
    CircleMarker: class {
      constructor(options) {Object.assign(this, options);}
      on(event, fn) {this[event] = fn;}
      off(event) {delete this[event];}
      hide() {this.hidden = true;}
      show() {this.hidden = false;}
    },
  };
  const data = {...points, features: points.features.map((feature, i) => ({
    ...feature, geometry: {type: 'Point', coordinates: [116.35 + i * .1, 39.92]},
  }))};
  const original = structuredClone(data);
  let picked;
  const layer = createViz(map, {provider: 'amap', region: 'mainland', SDK, data,
    effect: 'category-points', onPick: event => {picked = event.items[0];}});
  await layer.ready;
  const [first, second] = [...mounted];
  assert.notEqual(first.center.lng, original.features[0].geometry.coordinates[0]);
  assert.notEqual(first.fillColor, second.fillColor);
  assert.equal(layer.setFilter(f => f === data.features[0]), 1);
  assert.ok(second.hidden);
  first.click();
  assert.equal(picked, data.features[0]);
  await layer.setTheme('light');
  await layer.setData(data);
  assert.equal(mounted.size, 2);
  assert.equal(first.click, undefined);
  assert.deepEqual(data, original);
  assert.equal([...mounted][0].center.lng, first.center.lng);
  assert.ok([...mounted][1].hidden);
  assert.equal(layer.setFilter(), 2);
  assert.ok(![...mounted][1].hidden);
  layer.destroy();
  assert.equal(mounted.size, 0);
});
