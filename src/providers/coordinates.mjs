/** Local, approximate display conversions. Never infer a CRS from coordinate ranges. */
import { requireWgs84 } from '../shared/crs.mjs';
export const CRS = Object.freeze(['wgs84', 'gcj02', 'bd09']);
const PI = Math.PI;
const A = 6378245.0;
const EE = 0.006693421622965943;
const X_PI = (PI * 3000) / 180;

export function validateCoordinate(pair) {
  if (
    !Array.isArray(pair) ||
    pair.length < 2 ||
    typeof pair[0] !== 'number' ||
    typeof pair[1] !== 'number' ||
    !Number.isFinite(pair[0]) ||
    !Number.isFinite(pair[1]) ||
    pair[0] < -180 ||
    pair[0] > 180 ||
    pair[1] < -90 ||
    pair[1] > 90
  ) {
    throw new Error('坐标必须是有效的 [经度, 纬度] 数字，范围为 ±180 / ±90。');
  }
  return [pair[0], pair[1]];
}

/** Coarse exclusion guard. A false result alone never authorizes conversion. */
export function outOfChina(lng, lat) {
  validateCoordinate([lng, lat]);
  // The commonly copied 0.8293° lower bound wrongly shifts Singapore and much of SE Asia.
  // 18° keeps those datasets unchanged while covering the mainland/Hainan display area.
  return lng < 72.004 || lng > 137.8347 || lat < 18 || lat > 55.8271;
}

function checkCrs(crs) {
  if (!CRS.includes(crs)) throw new Error('必须明确指定坐标系：wgs84、gcj02 或 bd09；unknown 不能转换。');
}

function latitudeDelta(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  return r + ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
}

function longitudeDelta(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  return r + ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
}

function wgsToGcj([lng, lat]) {
  const rad = (lat / 180) * PI;
  const magic = 1 - EE * Math.sin(rad) ** 2;
  const sqrt = Math.sqrt(magic);
  const dlat = (latitudeDelta(lng - 105, lat - 35) * 180) / (((A * (1 - EE)) / (magic * sqrt)) * PI);
  const dlng = (longitudeDelta(lng - 105, lat - 35) * 180) / ((A / sqrt) * Math.cos(rad) * PI);
  return [lng + dlng, lat + dlat];
}

function gcjToWgs(pair) {
  // Iterative inversion improves numerical round-tripping; the model itself remains approximate.
  let estimate = [...pair];
  for (let i = 0; i < 8; i++) {
    const shifted = wgsToGcj(estimate);
    const dx = shifted[0] - pair[0],
      dy = shifted[1] - pair[1];
    estimate = [estimate[0] - dx, estimate[1] - dy];
    if (Math.abs(dx) + Math.abs(dy) < 1e-10) break;
  }
  return estimate;
}

function gcjToBd([x, y]) {
  const z = Math.sqrt(x * x + y * y) + 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006];
}

function bdToGcj([lng, lat]) {
  const x = lng - 0.0065,
    y = lat - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta), z * Math.sin(theta)];
}

function checkRegion(region) {
  if (region !== undefined && region !== 'mainland' && region !== 'overseas') {
    throw new Error('region 仅支持 mainland 或 overseas。混合地域数据需先拆分。');
  }
}

export function transformCoordinate(pair, from, to, { region } = {}) {
  checkCrs(from);
  checkCrs(to);
  checkRegion(region);
  const value = validateCoordinate(pair);
  if (from === to || region === 'overseas') return value;

  // Coordinates inside this box may also be in neighboring countries.
  // Use the box only to rule out conversion, never to choose a target datum.
  if (outOfChina(...value)) {
    if (region === 'mainland') throw new Error('坐标超出 mainland 转换范围，请核对地域。');
    return value;
  }
  if (!region) throw new Error('跨坐标系转换前请确认 region 为 mainland 或 overseas。');
  const gcj = from === 'wgs84' ? wgsToGcj(value) : from === 'bd09' ? bdToGcj(value) : value;
  return to === 'gcj02' ? gcj : to === 'wgs84' ? gcjToWgs(gcj) : gcjToBd(gcj);
}

export function conversionMetadata(from, to, { region } = {}) {
  checkCrs(from);
  checkCrs(to);
  checkRegion(region);
  const preserve = from === to || region === 'overseas';
  const approximate = !preserve && region === 'mainland';
  return {
    from,
    to,
    approximate,
    method: preserve ? 'identity' : approximate ? 'local-approximate-display-conversion' : 'requires-region',
    outsideGuard: approximate ? 'reject' : 'preserve-input',
    note: preserve
      ? '保留输入坐标。'
      : approximate
        ? '本地近似转换仅用于地图展示。始终从原始坐标转换，不重复转换。'
        : '请确认数据适用地域。矩形范围内也可能包含邻国地点，无法据此决定是否转换。',
  };
}

export function providerCrs(provider, region) {
  if (!['amap', 'baidu', 'tencent', 'maplibre', 'mapbox', 'google'].includes(provider)) {
    throw new Error('Unknown map provider');
  }
  region = region ?? undefined;
  if (region !== undefined && !['mainland', 'overseas'].includes(region)) {
    throw new Error('Use region mainland or overseas for a verified single-region dataset');
  }
  const datum = { amap: 'gcj02', baidu: 'bd09', tencent: 'gcj02' };
  if (Object.hasOwn(datum, provider) && !region)
    throw new Error('Confirm the display region before projecting');
  return region === 'mainland' && Object.hasOwn(datum, provider) ? datum[provider] : 'wgs84';
}

// Convert a display copy only. The source stays WGS84 for filtering, picking and re-rendering.
export function projectMapData(data, { provider, region }) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('Provider maps require a FeatureCollection');
  }
  requireWgs84(data);
  const target = providerCrs(provider, region);
  region = region ?? undefined;
  const convert = (coords) => {
    if (Array.isArray(coords?.[0])) return coords.map(convert);
    return transformCoordinate(coords, 'wgs84', target, { region });
  };
  return {
    type: 'FeatureCollection',
    metadata: { ...data.metadata, dataCrs: target, sourceCrs: 'wgs84' },
    features: data.features.map((feature) => ({
      ...feature,
      geometry: { ...feature.geometry, coordinates: convert(feature.geometry.coordinates) },
    })),
  };
}
