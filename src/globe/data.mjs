import { requireWgs84 } from '../shared/crs.mjs';

const finite = Number.isFinite;
const coordinate = (pair) =>
  Array.isArray(pair) &&
  pair.length >= 2 &&
  finite(pair[0]) &&
  finite(pair[1]) &&
  Math.abs(pair[0]) <= 180 &&
  Math.abs(pair[1]) <= 90;

export function checkGlobeProvider(provider) {
  if (provider !== undefined && provider !== 'globe.gl') {
    throw new Error('These globe components require the globe.gl provider');
  }
}

function features(input) {
  checkGlobeProvider(input?.provider);
  // Prevalidated feature arrays remain supported. GeoJSON needs an explicit CRS declaration.
  if (Array.isArray(input)) return input;
  if (input?.type !== 'FeatureCollection' || !Array.isArray(input.features)) return [];
  requireWgs84(input);
  return input.features;
}

// An explicitly bound missing metric must not fall back to a different raw field.
function globeMetric(properties, fallback) {
  if (properties?.__viz && Object.hasOwn(properties.__viz, 'value')) return properties.__viz.value;
  if (properties && Object.hasOwn(properties, 'value')) return properties.value;
  return properties?.[fallback];
}

export function normalizeGlobeFlights(input) {
  checkGlobeProvider(input?.provider);
  requireWgs84(input, { optional: true });
  const rows = Array.isArray(input) ? input : input?.routes;
  if (!Array.isArray(rows)) throw Error('Flight globe requires an OD array');
  const ids = new Set();
  return rows.map((row, index) => {
    const source = row.source ?? input?.origin?.position;
    const target = row.target ?? row.airport?.position;
    const id = String(row.id ?? index);
    if (!coordinate(source) || !coordinate(target) || ids.has(id))
      throw Error(`Invalid or duplicate flight at row ${index + 1}`);
    ids.add(id);
    return {
      id,
      source: [...source.slice(0, 2)],
      target: [...target.slice(0, 2)],
      label: String(row.label ?? row.name ?? row.airport?.name ?? id),
      category: String(row.category ?? row.region ?? 'Other'),
    };
  });
}

export function normalizeGlobeCountries(input) {
  const rows = features(input);
  if (!rows.length) throw Error('Country globe requires polygon features');
  return rows.map((feature, index) => {
    const geometry = feature.geometry,
      value = globeMetric(feature.properties, 'population');
    if (
      !['Polygon', 'MultiPolygon'].includes(geometry?.type) ||
      !Array.isArray(geometry.coordinates) ||
      !geometry.coordinates.length
    )
      throw Error(`Invalid country polygon at row ${index + 1}`);
    if (value !== null && value !== undefined && (!finite(value) || value < 0))
      throw Error(`Invalid country value at row ${index + 1}`);
    return {
      id: String(feature.id ?? feature.properties?.iso3 ?? index),
      label: String(
        feature.properties?.__viz?.label ?? feature.properties?.name ?? feature.properties?.ADMIN ?? 'Region'
      ),
      value: value ?? null,
      geometry,
    };
  });
}

export function normalizeGlobeSpikes(input) {
  const rows = features(input);
  if (!rows.length) throw Error('Spike globe requires point features');
  return rows.map((feature, index) => {
    const coordinates = feature.geometry?.coordinates,
      value = globeMetric(feature.properties, 'mag');
    if (feature.geometry?.type !== 'Point' || !coordinate(coordinates) || !finite(value))
      throw Error(`Invalid spike at row ${index + 1}`);
    return {
      id: String(feature.id ?? index),
      lng: coordinates[0],
      lat: coordinates[1],
      value,
      label: String(
        feature.properties?.__viz?.label ??
          feature.properties?.place ??
          feature.properties?.name ??
          `Event ${index + 1}`
      ),
    };
  });
}
