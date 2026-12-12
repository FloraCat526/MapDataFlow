import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGlobe, createViz, normalizeGlobeSpikes } from '../src/globe/index.mjs';
import {
  createSceneTarget,
  normalizeScene,
  normalizeItinerary,
  normalizeStory,
} from '../src/scene/index.mjs';

test('a requested provider cannot be ignored by single-engine components', () => {
  assert.throws(() => createGlobe({}, { provider: 'mapbox' }), /globe\.gl provider/);
  assert.throws(
    () => createViz({}, { effect: 'flight', data: [], provider: 'google' }),
    /globe\.gl provider/
  );
  assert.throws(() => normalizeItinerary({ provider: 'amap', days: [{}] }), /maplibre provider/);
  assert.throws(() => normalizeStory({ provider: 'baidu', events: [{}] }), /maplibre provider/);
});

test('a mismatched scene fails before a target SDK is fetched', async () => {
  assert.throws(() => normalizeScene({ provider: 'mapbox' }, { provider: 'maplibre' }), /conflicts/);
  await assert.rejects(
    createSceneTarget({}, { provider: 'maplibre', config: { provider: 'mapbox' } }),
    /conflicts/
  );
  await assert.rejects(createSceneTarget({}, { config: { provider: 'google' } }), /Unknown scene provider/);
});

test('scene credentials are provider-specific and cannot silently select a target', async () => {
  for (const config of [
    { mapboxToken: 'pk.synthetic' },
    { provider: 'mapbox', mapboxToken: 'pk.synthetic' },
    { token: 'pk.synthetic' },
    { provider: 'mapbox', apiKey: 'synthetic' },
  ]) {
    await assert.rejects(createSceneTarget({}, { config }), /Unsupported scene settings/);
  }
  await assert.rejects(createSceneTarget({}, { config: { provider: 'mapbox' } }), /public browser token/);
});

test('globe GeoJSON requires a resolved WGS84 datum', () => {
  const data = {
    type: 'FeatureCollection',
    features: [{ geometry: { type: 'Point', coordinates: [12, 34] }, properties: { value: 7 } }],
  };
  assert.throws(() => normalizeGlobeSpikes(data), /WGS84/);
  assert.equal(normalizeGlobeSpikes({ ...data, metadata: { dataCrs: 'wgs84' } })[0].value, 7);
});
