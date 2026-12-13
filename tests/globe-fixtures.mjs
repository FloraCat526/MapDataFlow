import assert from 'node:assert/strict';
import * as three from 'three';
import * as h3 from 'h3-js';
import { globeRuntime } from '../src/globe/runtime.mjs';

export function fakeGlobe() {
  const settings = new Map();
  const controls = { autoRotate: true };
  const scene = new three.Scene();
  const globe = new Proxy(
    {
      controls: () => controls,
      scene: () => scene,
      getGlobeRadius: () => 100,
      height: () => 750,
      getCoords: (lat, lng, alt = 0) =>
        new three.Vector3().setFromSphericalCoords(
          100 * (1 + alt),
          ((90 - lat) * Math.PI) / 180,
          (lng * Math.PI) / 180
        ),
    },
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
  Object.assign(globeRuntime(globe), { three, h3 });
  return globe;
}
export const feature = (lng, lat, value) => ({
  type: 'Feature',
  properties: { value },
  geometry: { type: 'Point', coordinates: [lng, lat] },
});
export function sampleAt(layer, lng, lat = 0) {
  const batch = layer.packet.custom[0];
  const from = layer.globe.getCoords(lat, lng, 2);
  const ray = new three.Raycaster(from, from.clone().normalize().negate());
  const hits = ray.intersectObject(batch.object, false);
  if (!hits.length) return null;
  assert.equal(hits.length, 1);
  return { ...batch.row, radius: hits[0].point.length() };
}
