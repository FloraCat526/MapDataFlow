// The public map entry binds the complete registry. HTML exports bind only their renderer family.
import { instantiateViz } from './component.mjs';
import { createGlComponents } from './gl-components.mjs';
import { mountAdditivePoints } from './layers/additive-points.mjs';
import { GL_EFFECTS } from './effects.mjs';
import { createSwitcher } from './switcher.mjs';
import { createProviderViz } from './provider-component.mjs';

export {
  FlightViz,
  PulseViz,
  RadarViz,
  HexagonViz,
  GridViz,
  ColumnViz,
  HeatSurfaceViz,
  FlowViz,
  TrackViz,
} from './effects.mjs';
export { MAP_STYLES } from '../shared/map-styles.mjs';
export { DOT_PRESETS } from '../shared/map-dots.mjs';
export { createMapStyle, normalizeBasemap, applyBasemap } from '../shared/basemap.mjs';
export { createProviderMap } from '../providers/create-map.mjs';
export {
  CRS,
  validateCoordinate,
  outOfChina,
  transformCoordinate,
  conversionMetadata,
  providerCrs,
  projectMapData,
} from '../providers/coordinates.mjs';
export { prepareGlLayer, mountGlLayer } from './layers/gl.mjs';
export { mountExtensionLayer } from './layers/extensions.mjs';
export { createThemeController } from './theme.mjs';
export { effectExplanation } from './encoding.mjs';
export * as viewModel from './view-model.mjs';
export { colorMapping } from './color-scale.mjs';

const standard = createGlComponents(mountAdditivePoints);
export const {
  points: PointsViz,
  bubble: BubbleViz,
  cluster: ClusterViz,
  heatmap: HeatmapViz,
  line: LineViz,
  fill: FillViz,
  extrusion: ExtrusionViz,
} = standard;
export const COMPONENTS = Object.freeze({ ...standard, ...GL_EFFECTS });

export function createViz(map, options = {}) {
  const { provider = 'maplibre' } = options;
  if (provider === 'maplibre' || provider === 'mapbox') {
    return instantiateViz(COMPONENTS, map, options);
  }
  return createProviderViz(map, options);
}

export function createVizSwitcher(map, data, options = {}) {
  const { SDK, region, ...shared } = options;
  return createSwitcher(
    (target, request) => {
      if (request.provider === 'maplibre' || request.provider === 'mapbox') return createViz(target, request);
      return createViz(target, { ...request, SDK, region });
    },
    map,
    data,
    shared
  );
}
