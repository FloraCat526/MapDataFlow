import assert from 'node:assert/strict';
import test from 'node:test';
import { map, globe, scene } from '../src/index.mjs';
import { aggregateHexagons } from '../src/map/layers/maplibre.mjs';
import { conversionMetadata, transformCoordinate } from '../src/map/index.mjs';

test('a coarse bounding box cannot silently shift Seoul or Osaka', () => {
  for (const point of [
    [126.978, 37.5665],
    [135.5023, 34.6937],
  ]) {
    for (const target of ['gcj02', 'bd09']) {
      assert.throws(() => transformCoordinate(point, 'wgs84', target), /region/);
      const result = transformCoordinate(point, 'wgs84', target, { region: 'overseas' });
      assert.deepEqual(result, point);
      assert.notEqual(result, point);
    }
  }
  assert.equal(conversionMetadata('wgs84', 'gcj02').method, 'requires-region');
  assert.equal(conversionMetadata('wgs84', 'bd09', { region: 'overseas' }).method, 'identity');
});

test('explicit mainland conversion uses a display copy and remains reversible', () => {
  const source = Object.freeze([116.4, 39.9]);
  const options = { region: 'mainland' };
  for (const target of ['gcj02', 'bd09']) {
    const projected = transformCoordinate(source, 'wgs84', target, options);
    assert.notDeepEqual(projected, source);
    const original = transformCoordinate(projected, target, 'wgs84', options);
    assert.ok(original.every((v, i) => Math.abs(v - source[i]) < 0.00001));
    assert.equal(conversionMetadata('wgs84', target, options).approximate, true);
  }
  assert.deepEqual(transformCoordinate(source, 'wgs84', 'wgs84'), source);
  assert.throws(() => transformCoordinate(source, 'wgs84', 'bd09', { region: 'mixed' }), /region/);
  const singapore = [103.82, 1.35];
  assert.deepEqual(transformCoordinate(singapore, 'wgs84', 'gcj02'), singapore);
  assert.throws(() => transformCoordinate(singapore, 'wgs84', 'gcj02', options), /mainland/);
});

test('conflicting coordinate declarations fail at the public map, globe and scene entries', () => {
  const geo = {
    type: 'FeatureCollection',
    metadata: { dataCrs: 'wgs84' },
    features: [{ id: 'one', geometry: { type: 'Point', coordinates: [12, 34] }, properties: { value: 1 } }],
  };
  for (const problem of [
    { crs: 'EPSG:3857' },
    { crs: { type: 'EPSG', properties: { code: 3857 } } },
    { metadata: { dataCrs: 'wgs84', source: { crsResolution: { action: 'unresolved' } } } },
    { metadata: { dataCrs: 'wgs84', status: 'needs_crs' } },
  ]) {
    const data = { ...geo, ...problem };
    for (const run of [
      () => map.projectMapData(data, { provider: 'maplibre' }),
      () => map.prepareGlLayer(data, { effect: 'points' }),
      () => aggregateHexagons(data),
      () => globe.normalizeGlobePoints(data),
      () => globe.normalizeGlobeFlights({ ...problem, routes: [] }),
      () => scene.normalizeItinerary({ ...problem, days: [{}] }),
      () => scene.normalizeStory({ ...problem, events: [{}] }),
      () => scene.normalizeScene({ ...problem, schemaVersion: 1 }),
    ])
      assert.throws(run, /WGS84/);
  }
  for (const crs of ['EPSG:4326', { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }]) {
    assert.equal(map.projectMapData({ ...geo, crs }, { provider: 'google' }).metadata.dataCrs, 'wgs84');
  }
  assert.deepEqual(globe.normalizeGlobeFlights({ routes: [] }), []);
});
