// The public map entry binds the complete registry. HTML exports bind only their renderer family.
import {instantiateViz} from './base.mjs';
import {glComponents} from './gl.mjs';
import {mountAdditivePoints} from './point-glow.mjs';
import {EFFECT_COMPONENTS} from './effects.mjs';
import {mapSwitcher} from './switcher.mjs';
import {mountProviderLayer} from '../../renderers/provider-layer.mjs';

export {FlyLineViz, RippleViz, RadarScanViz, HexagonViz} from './effects.mjs';
export {createProviderMap} from '../../providers/browser.mjs';
export {
  CRS, validateCoordinate, outOfChina, transformCoordinate, conversionMetadata,
  providerCrs, projectMapData,
} from '../../basemaps/coordinates.mjs';
export {prepareRecipe, mountRecipe} from '../../recipes/gl-layers.mjs';
export {mountOfficialRecipe} from '../../recipes/official-layers.mjs';
export {createThemeController} from '../../shared/gl-theme.mjs';
export {effectExplanation} from '../../shared/encoding.mjs';
export * as viewModel from '../../shared/view-model.mjs';
export {colorMapping} from '../../shared/color-scale.mjs';

const standard = glComponents(mountAdditivePoints);
export const {
  points: PointViz, 'category-points': CategoryPointsViz, 'point-color': MetricPointsViz,
  bubble: BubbleViz, cluster: ClusterViz, heatmap: HeatmapViz, line: LineViz,
  fill: ChoroplethViz, extrusion: ExtrusionViz,
} = standard;
export const VIZ_COMPONENTS = Object.freeze({...standard, ...EFFECT_COMPONENTS});

export function createViz(map, options) {
  const {provider = 'maplibre'} = options;
  if (provider === 'maplibre' || provider === 'mapbox') {
    return instantiateViz(VIZ_COMPONENTS, map, options);
  }
  return mountProviderLayer(map, options);
}

export function createVizSwitcher(map, data, options = {}) {
  const {SDK, region, ...shared} = options;
  return mapSwitcher((target, request) => {
    if (request.provider === 'maplibre' || request.provider === 'mapbox') return createViz(target, request);
    return createViz(target, {...request, SDK, region});
  }, map, data, shared);
}
