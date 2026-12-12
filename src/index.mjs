// Discover by domain first. Some effects (e.g. flight) use different renderers and inputs.
import * as map from './map/index.mjs';
import * as globe from './globe/index.mjs';
import * as scene from './scene/index.mjs';

export { map, globe, scene };

export const COMPONENTS = Object.freeze({
  map: map.COMPONENTS,
  globe: globe.COMPONENTS,
  scene: scene.COMPONENTS,
});

export { getCapabilities } from './providers/catalog.mjs';
