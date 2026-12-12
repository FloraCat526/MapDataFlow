// Match the WGS84 declarations recognized by profile_geo.normalize_crs.
function declaresWgs84(crs) {
  if (crs == null) return true;
  if (typeof crs === 'object') {
    if (String(crs.type).toUpperCase() === 'EPSG') return String(crs.properties?.code) === '4326';
    if (crs.type !== 'name') return false;
    crs = crs.properties?.name;
  }
  if (typeof crs !== 'string') return false;
  const name = crs.trim().toLowerCase();
  return (
    ['wgs84', 'wgs-84', 'wgs 84', 'crs84', 'ogc:crs84', 'epsg:4326', 'epsg4326'].includes(name) ||
    /^urn:ogc:def:crs:(?:epsg:[^:]*:4326|ogc:[^:]*:crs84)$/.test(name) ||
    /^https?:\/\/www\.opengis\.net\/def\/crs\/(?:epsg\/[^/]+\/4326|ogc\/[^/]+\/crs84)$/.test(name)
  );
}

// OD and itinerary formats may omit metadata. A conflicting declaration always fails.
export function requireWgs84(input, { optional = false } = {}) {
  const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const { metadata = {}, crs } = input ?? {};
  const { dataCrs, source = {} } = metadata ?? {};
  const { crsResolution = {} } = source ?? {};
  if (
    !record(metadata) ||
    (dataCrs !== 'wgs84' && !(optional && dataCrs === undefined)) ||
    !declaresWgs84(crs) ||
    metadata.status === 'needs_crs' ||
    !(record(source) || typeof source === 'string') ||
    !record(crsResolution) ||
    crsResolution.action === 'unresolved'
  ) {
    throw new Error('Input requires verified WGS84 coordinates');
  }
}
