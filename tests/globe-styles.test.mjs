import assert from 'node:assert/strict';
import test from 'node:test';
import { GLOBE_STYLES, COMPONENTS, normalizeGlobePoints } from '../src/globe/index.mjs';
import { surfaceOptions } from '../src/globe/surface.mjs';
import { checkGlobeStyle, globeColor, globeScale } from '../src/globe/options.mjs';
import { globeDensity } from '../src/globe/layers/heat.mjs';
import { globeBins } from '../src/globe/layers/hexagon.mjs';

test('surface presets are independent of markers and component styles fail closed', () => {
  assert.deepEqual(GLOBE_STYLES, [
    'dots',
    'atlas-dark',
    'atlas-light',
    'atlas-stars',
    'satellite-dark',
    'satellite-day',
  ]);
  for (const preset of GLOBE_STYLES)
    assert.equal(surfaceOptions(preset, { atmosphere: false }).atmosphere, false);
  assert.equal(surfaceOptions('dots', { dotSpacing: 2.5 }).dotSpacing, 2.5);
  assert.throws(() => surfaceOptions('atlas-dark', { dotSpacing: 2 }), /dots/);
  assert.throws(() => surfaceOptions('satellite-day', { oceanColor: '#123456' }), /imagery/);
  assert.equal(Object.hasOwn(COMPONENTS, 'raster'), false);
  const input = {
    glow: true,
    glowRadius: 9,
    glowColor: '#ffdd88',
    glowIntensity: 0.8,
    falloff: 2.4,
    blend: 'additive',
    radius: [0.5, 4],
    intensity: [0.1, 1.6],
    strokeWidth: 0.5,
    pulse: true,
  };
  const style = checkGlobeStyle('points', input);
  assert.deepEqual(style, input);
  input.radius[0] = 100;
  assert.equal(style.radius[0], 0.5);
  assert.deepEqual(checkGlobeStyle('points', { color: '#ff8800' }), { colors: ['#ff8800'] });
  for (const [effect, options] of [
    ['points', { glow: 'yes' }],
    ['bubble', { breathIntensity: 1.1 }],
    ['pulse', { breathIntensity: -0.01 }],
    ['pulse', { duration: 0 }],
    ['bubble', { riseDuration: 1500 }],
    ['column', { riseDuration: -1 }],
    ['column', { riseDelay: true }],
    ['heatmap', { riseDuration: 300 }],
    ['heat-surface', { riseDelay: Infinity }],
    ['heat-surface', { riseDuration: 120001 }],
    ['hexagon', { riseDuration: -1 }],
    ['points', { glowRadius: -1 }],
    ['points', { colors: ['red'] }],
    ['points', { color: '#ff8800', colors: ['#ffffff'] }],
    ['points', { radius: [1, 2, 3] }],
    ['pulse', { rings: 2.1 }],
    ['flight', { arcScale: 0.1, altitude: 0.2 }],
    ['heat-surface', { sides: 16 }],
    ['heat-surface', { radius: 0.4 }],
    ['heat-surface', { height: [0.1, 0.2] }],
    ['heat-surface', { tipRadius: 1 }],
    ['heat-surface', { glow: true }],
    ['heat-surface', { bandwidth: 0.8 }],
    ['heat-surface', { heightScale: 'power' }],
    ['heat-surface', { sharpness: 0.99 }],
    ['heat-surface', { sharpness: 7 }],
    ['heat-surface', { threshold: 1 }],
    ['heatmap', { sharpness: 2 }],
    ['column', { bandwidth: 2 }],
    ['hexagon', { resolution: 16 }],
    ['heatmap', { height: 0.1 }],
    ['choropleth', { glow: true }],
  ])
    assert.throws(() => checkGlobeStyle(effect, options));
});

test('the point reader keeps zero, rejects invalid coordinates and never replaces an explicitly missing metric', () => {
  const p = (coordinates, properties) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates },
    properties,
  });
  const input = {
    type: 'FeatureCollection',
    metadata: { dataCrs: 'wgs84' },
    features: [p([180, 90], { area: 0, name: 'Pole' })],
  };
  assert.equal(normalizeGlobePoints(input, { valueField: 'area' })[0].value, 0);
  assert.equal(normalizeGlobePoints(input, { metric: 'count' })[0].value, 1);
  assert.throws(() => normalizeGlobePoints({ ...input, metadata: { dataCrs: 'gcj02' } }));
  assert.throws(() => normalizeGlobePoints([p([181, -1], { value: 0 })]));
  assert.throws(() => normalizeGlobePoints([p([0, 0], { value: 8, __viz: { value: null } })]));
  assert.throws(() => normalizeGlobePoints([p([0, 0], { value: 8, weight: '3' })], { valueField: 'weight' }));
});

test('shared scales clamp correctly for comparisons and categorical ramps do not extrapolate', () => {
  const data = [{ value: 0 }, { value: 16 }];
  const scale = globeScale(data, { minValue: 0, maxValue: 64 }, 'sqrt');
  assert.equal(scale.ratio(16), 0.5);
  assert.equal(scale.ratio(100), 1);
  assert.equal(globeScale([{ value: 4 }], {}, 'linear').ratio(4), 0.5);
  assert.throws(() => globeScale(data, { minValue: 1, maxValue: 1 }, 'linear'));
  assert.throws(() => globeScale([{ value: -1 }], {}, 'log'));
  assert.equal(globeColor(['#000000', '#ffffff'], 0.5), '#808080');
  assert.equal(globeColor(['#ffffff', '#010101'], 2), '#010101');
});

test('spherical density wraps at the antimeridian and preserves constant polar latitude', () => {
  const sample = (lng, lat = 0, value = 1) => ({ lng, lat, value });
  const { width, height, values, maximum } = globeDensity([sample(179), sample(-179)], 5);
  const middle = (height / 2) * width;
  assert.ok(maximum > 1.9 && maximum <= 2);
  assert.ok(Math.abs(values[middle + 1] - values[middle + width - 1]) < 1e-10);
  assert.equal(values[middle + width / 2], 0);
  const pole = globeDensity([sample(30, 90, 3)], 5);
  for (let x = 0; x < width; x++) assert.ok(Math.abs(pole.values[x] - 3) < 1e-10);
  assert.equal(globeDensity([sample(0, 0, 0)], 3).maximum, 0);
  assert.throws(() => globeDensity([sample(0, 0, -1)], 3), /nonnegative/);
});

test('grid counts and numeric reductions use the same H3 cell and preserve zero', () => {
  const rows = [0, 3, 9].map((value) => ({ lat: 2, lng: 3, value }));
  const h3 = { latLngToCell: (lat, lng, res) => [lat, lng, res].join('/'), cellToLatLng: () => [2, 3] };
  for (const [aggregation, value] of Object.entries({ count: 3, sum: 12, mean: 4, min: 0, max: 9 })) {
    const [bin] = globeBins(rows, { resolution: 3, aggregation }, h3);
    assert.deepEqual([bin.id, bin.count, bin.value], ['2/3/3', 3, value]);
  }
  assert.throws(() => globeBins(rows, {}, null), /h3-js/);
});
