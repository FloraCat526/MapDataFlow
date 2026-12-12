import {transformCoordinate} from '../adapters/coords.mjs';

// Convert a display copy only. The source stays WGS84 for filtering, picking and re-rendering.
export function projectMapData(data, {provider, region}) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) ||
      data.metadata?.dataCrs !== 'wgs84' || data.metadata.status === 'needs_crs' ||
      data.metadata.source?.crsResolution?.action === 'unresolved') {
    throw new Error('Provider maps require verified WGS84 input');
  }
  region = region ?? undefined;
  if (region !== undefined && !['mainland', 'overseas'].includes(region)) {
    throw new Error('Use region mainland or overseas for a verified single-region dataset');
  }
  const datum = {amap: 'gcj02', baidu: 'bd09', tencent: 'gcj02'};
  if (Object.hasOwn(datum, provider) && !region) throw new Error('Confirm the display region before projecting');
  const target = region === 'mainland' && Object.hasOwn(datum, provider) ? datum[provider] : 'wgs84';
  const convert = coords => {
    if (Array.isArray(coords?.[0])) return coords.map(convert);
    return transformCoordinate(coords, 'wgs84', target, {region});
  };
  return {
    type: 'FeatureCollection',
    metadata: {...data.metadata, dataCrs: target, sourceCrs: 'wgs84'},
    features: data.features.map(feature => ({
      ...feature,
      geometry: {...feature.geometry, coordinates: convert(feature.geometry.coordinates)},
    })),
  };
}
