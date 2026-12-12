import assert from 'node:assert/strict';
import test from 'node:test';
import { createViz } from '../src/globe/index.mjs';

function fakeGlobe() {
  const settings = new Map();
  const controls = { autoRotate: true };
  const globe = new Proxy(
    { controls: () => controls },
    {
      get(target, name) {
        if (Object.hasOwn(target, name)) return target[name];
        // Globe.GL methods read the current value or set it and return the instance.
        return (...args) => {
          if (args.length === 0) return settings.get(name);
          settings.set(name, args[0]);
          return globe;
        };
      },
    }
  );
  return globe;
}

test('releasing an old globe layer preserves data owned by another effect', () => {
  const globe = fakeGlobe();
  const flight = createViz(globe, {
    effect: 'flight',
    data: [{ id: 'route', source: [10, 11], target: [20, 21] }],
  });
  const region = createViz(globe, {
    effect: 'choropleth',
    data: [
      {
        type: 'Feature',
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
        properties: { value: 10 },
      },
    ],
  });
  const spikes = createViz(globe, {
    effect: 'spikes',
    data: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [20, 21] }, properties: { value: 2 } }],
  });

  const spikeColor = globe.pointColor();
  globe.onArcHover()(globe.arcsData()[0]);
  assert.equal(globe.pointColor(), spikeColor);

  flight.destroy();
  assert.deepEqual(globe.arcsData(), []);
  assert.equal(globe.pointsData()[0].value, 2);
  assert.equal(globe.polygonsData()[0].value, 10);
  assert.equal(globe.controls().autoRotate, true);

  region.destroy();
  assert.deepEqual(globe.polygonsData(), []);
  assert.equal(globe.pointsData()[0].value, 2);

  spikes.destroy();
  assert.deepEqual(globe.pointsData(), []);
  assert.equal(globe.controls().autoRotate, false);
});

test('a replacement layer restores rotation only when motion is enabled', () => {
  const globe = fakeGlobe();
  const data = [{ id: 'route', source: [10, 11], target: [20, 21] }];
  for (const motion of [true, false, true]) {
    const layer = createViz(globe, { effect: 'flight', motion, data });
    assert.equal(globe.controls().autoRotate, motion);
    layer.destroy();
    assert.equal(globe.controls().autoRotate, false);
  }
});

test('the globe factory rejects unknown effects', () => {
  assert.throws(() => createViz(fakeGlobe(), { effect: 'unknown', data: [] }), /Unknown globe visualization/);
});
