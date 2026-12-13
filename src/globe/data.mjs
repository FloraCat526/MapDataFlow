import { requireWgs84 } from '../shared/crs.mjs';

const validGlobeCoordinate = (pair) =>
  Array.isArray(pair) &&
  pair.length >= 2 &&
  Number.isFinite(pair[0]) &&
  Number.isFinite(pair[1]) &&
  Math.abs(pair[0]) <= 180 &&
  Math.abs(pair[1]) <= 90;

export function checkGlobeProvider(provider) {
  if (provider !== undefined && provider !== 'globe.gl')
    throw Error('These globe components require the globe.gl provider');
}

function globeFeatures(input) {
  checkGlobeProvider(input?.provider);
  if (Array.isArray(input)) return input;
  requireWgs84(input);
  if (input?.type !== 'FeatureCollection' || !Array.isArray(input.features))
    throw Error('Globe layers require a GeoJSON FeatureCollection');
  return input.features;
}

// Preserve an explicitly bound null, even if another raw property happens to contain a number.
function readGlobeMetric(properties, field, fallback) {
  if (field) return properties[field];
  if (properties.__viz && Object.hasOwn(properties.__viz, 'value')) return properties.__viz.value;
  if (Object.hasOwn(properties, 'value')) return properties.value;
  return fallback ? properties[fallback] : undefined;
}

export function normalizeGlobeFlights(input, { valueField, labelField } = {}) {
  checkGlobeProvider(input?.provider);
  requireWgs84(input, { optional: true });
  const rows = Array.isArray(input) ? input : input?.routes;
  if (!Array.isArray(rows)) throw Error('Flight globe requires an OD array');
  const ids = new Set();
  return rows.map((row, index) => {
    const source = row?.source ?? input?.origin?.position,
      target = row?.target ?? row?.airport?.position;
    const id = String(row?.id ?? index);
    if (!validGlobeCoordinate(source) || !validGlobeCoordinate(target) || row.id === null || ids.has(id))
      throw Error(`Invalid or duplicate flight at row ${index + 1}`);
    const value = valueField ? row[valueField] : row.value;
    if ((valueField || value != null) && (!Number.isFinite(value) || value < 0))
      throw Error(`Invalid flight weight at row ${index + 1}`);
    ids.add(id);
    const label = labelField ? row[labelField] : (row.label ?? row.name ?? row.airport?.name);
    return {
      id,
      source: source.slice(0, 2),
      target: target.slice(0, 2),
      label: String(label ?? id),
      category: String(row.category ?? row.region ?? 'Other'),
      value: value ?? null,
    };
  });
}

export function normalizeGlobeCountries(input, { valueField, labelField } = {}) {
  const features = globeFeatures(input);
  if (!features.length) throw Error('Country globe requires polygon features');
  let found = false;
  const rows = features.map((feature, index) => {
    const geometry = feature?.geometry,
      props = feature?.properties ?? {};
    const value = readGlobeMetric(props, valueField, 'population');
    found ||= Object.hasOwn(props, valueField);
    const polys =
      geometry?.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry?.type === 'MultiPolygon'
          ? geometry.coordinates
          : null;
    if (
      !Array.isArray(polys) ||
      !polys.length ||
      !polys.every(
        (p) =>
          Array.isArray(p) &&
          p.length &&
          p.every(
            (r) =>
              Array.isArray(r) &&
              r.length >= 4 &&
              r.every(validGlobeCoordinate) &&
              r[0][0] === r.at(-1)[0] &&
              r[0][1] === r.at(-1)[1]
          )
      )
    )
      throw Error(`Invalid country polygon at row ${index + 1}`);
    if (value != null && (!Number.isFinite(value) || value < 0))
      throw Error(`Invalid country value at row ${index + 1}`);
    const label = labelField ? props[labelField] : (props.__viz?.label ?? props.name ?? props.ADMIN);
    return {
      id: String(feature.id ?? props.iso3 ?? index),
      label: String(label ?? 'Region'),
      value: value ?? null,
      geometry,
    };
  });
  if (valueField && !found) throw Error('Unknown region valueField: ' + valueField);
  return rows;
}

export function normalizeGlobePoints(input, { valueField, labelField, metric = 'required' } = {}) {
  const rows = globeFeatures(input);
  if (!rows.length) throw Error('Globe layer requires point features');
  return rows.map((feature, index) => {
    const position = feature?.geometry?.coordinates,
      props = feature?.properties ?? {};
    const raw = readGlobeMetric(props, valueField);
    const value = metric === 'count' ? 1 : (raw ?? null);
    if (
      feature?.geometry?.type !== 'Point' ||
      !validGlobeCoordinate(position) ||
      (value === null ? metric === 'required' || valueField : !Number.isFinite(value))
    ) {
      throw Error(`Invalid globe point or metric at row ${index + 1}`);
    }
    const label = labelField ? props[labelField] : (props.__viz?.label ?? props.place ?? props.name);
    return {
      id: String(feature.id ?? index),
      lng: position[0],
      lat: position[1],
      value,
      label: String(label ?? `Record ${index + 1}`),
    };
  });
}
