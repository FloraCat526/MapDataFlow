// Public map facade. A standalone page bundles only the selected renderer family.
import {createViz as createGLViz, createVizSwitcher as createSwitcher} from './gl.mjs';
import {mountProviderLayer} from '../../renderers/provider-layer.mjs';

export * from './gl.mjs';
export {createProviderMap} from '../../providers/browser.mjs';
export {projectMapData} from '../../basemaps/coordinates.mjs';

export function createViz(map, options) {
  const {provider = 'maplibre'} = options;
  if (provider === 'maplibre' || provider === 'mapbox') return createGLViz(map, options);
  return mountProviderLayer(map, options);
}

export function createVizSwitcher(map, data, options = {}) {
  const {SDK, region, ...shared} = options;
  return createSwitcher(map, data, shared, (target, request) => {
    if (request.provider === 'maplibre' || request.provider === 'mapbox') return createGLViz(target, request);
    return mountProviderLayer(target, {...request, SDK, region});
  });
}
