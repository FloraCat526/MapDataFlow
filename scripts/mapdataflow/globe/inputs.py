"""Validate Globe.GL inputs and retain only display properties."""

import math

from mapdataflow.coordinates import display_geometry, require_wgs84
from mapdataflow.providers import CATALOG, resolve_provider

GLOBE_PROVIDER = CATALOG['globe']['providers']['globe.gl']
GLOBE_EFFECTS = tuple(GLOBE_PROVIDER['effects'])


def coordinate(value):
    return (
        isinstance(value, (list, tuple))
        and len(value) >= 2
        and all(
            isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in value[:2]
        )
        and abs(value[0]) <= 180
        and abs(value[1]) <= 90
    )


def scalar(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def polygon_coordinates(geometry):
    polygons = [geometry['coordinates']] if geometry.get('type') == 'Polygon' else geometry['coordinates']
    return (
        isinstance(polygons, list)
        and bool(polygons)
        and all(
            isinstance(rings, list)
            and bool(rings)
            and all(
                isinstance(ring, list)
                and len(ring) >= 4
                and all(coordinate(point) for point in ring)
                and ring[0][:2] == ring[-1][:2]
                for ring in rings
            )
            for rings in polygons
        )
    )


def prepare(data, effect, value_field=None, label_field=None, *, provider=None, metric=None):
    if effect not in GLOBE_EFFECTS:
        raise ValueError(f'Unknown globe effect: {effect}')
    requested = data.get('provider') if isinstance(data, dict) else None
    resolve_provider(domain='globe', effect=effect, provider=provider, requested=requested)
    if effect == 'flight':
        if isinstance(data, dict):
            require_wgs84(data, optional=True)
        rows = data if isinstance(data, list) else data.get('routes', []) if isinstance(data, dict) else []
        if not isinstance(rows, list) or not rows:
            raise ValueError('flight needs an OD array or a routes array')
        origin = data.get('origin') if isinstance(data, dict) else None
        origin = origin.get('position') if isinstance(origin, dict) else None
        result, ids = [], set()
        for index, row in enumerate(rows):
            if not isinstance(row, dict):
                raise ValueError(f'invalid OD row {index + 1}')
            airport = row.get('airport')
            airport = airport if isinstance(airport, dict) else {}
            src = row.get('source', origin)
            dst = row.get('target', airport.get('position'))
            item_id = row.get('id', index)
            label = (
                row.get(label_field)
                if label_field
                else row.get('label', row.get('name', airport.get('name')))
            )
            category = row.get('category', row.get('region'))
            value = row.get(value_field or 'value')
            if (value_field or value is not None) and (not scalar(value) or value < 0):
                raise ValueError(f'invalid flight weight at row {index + 1}')
            if (
                not coordinate(src)
                or not coordinate(dst)
                or item_id is None
                or str(item_id) in ids
                or any(isinstance(field, (list, dict)) for field in (item_id, label, category))
            ):
                raise ValueError(f'invalid or duplicate OD row {index + 1}')
            ids.add(str(item_id))
            result.append(
                {
                    'id': str(item_id),
                    'source': src[:2],
                    'value': value,
                    'target': dst[:2],
                    'label': label if label is not None else str(item_id),
                    'category': category if category is not None else 'Other',
                }
            )
        return result
    if (
        not isinstance(data, dict)
        or data.get('type') != 'FeatureCollection'
        or not isinstance(data.get('features'), list)
    ):
        raise ValueError('Globe layers require a GeoJSON FeatureCollection')
    require_wgs84(data)
    result = []
    found_value_field = False
    for index, feature in enumerate(data['features']):
        if not isinstance(feature, dict) or not isinstance(feature.get('geometry'), dict):
            raise ValueError(f'invalid feature at row {index + 1}')
        geometry = feature['geometry']
        props = feature.get('properties')
        if props is None:
            props = {}
        if not isinstance(props, dict) or not isinstance(props.get('__viz', {}), dict):
            raise ValueError(f'invalid properties at row {index + 1}')
        viz = props.get('__viz', {})
        if value_field:
            found_value_field = found_value_field or value_field in props
            value = props.get(value_field)
        else:
            fallback = props.get('population') if effect == 'choropleth' else None
            value = viz.get('value', props.get('value', fallback))
        label = (
            props.get(label_field)
            if label_field
            else viz.get(
                'label', props.get('name', props.get('place', props.get('ADMIN', f'Record {index + 1}')))
            )
        )
        if isinstance(label, (list, dict)) or isinstance(feature.get('id'), (list, dict)):
            raise ValueError(f'invalid label or ID at row {index + 1}')
        if effect == 'choropleth':
            if (
                geometry.get('type') not in ('Polygon', 'MultiPolygon')
                or not geometry.get('coordinates')
                or not polygon_coordinates(geometry)
            ):
                raise ValueError(f'country row {index + 1} needs Polygon/MultiPolygon')
            if value is not None and (not scalar(value) or value < 0):
                raise ValueError(f'country row {index + 1} has invalid value')
        else:
            if metric == 'count':
                value = 1
            optional = effect in ('points', 'pulse') and value_field is None
            if geometry.get('type') != 'Point' or not coordinate(geometry.get('coordinates')):
                raise ValueError(f'{effect} row {index + 1} needs a valid Point')
            if not (optional and value is None) and not scalar(value):
                raise ValueError(f'{effect} row {index + 1} needs a numeric metric')
            if effect in ('bubble', 'heatmap', 'heat-surface') and value < 0:
                raise ValueError(f'{effect} requires nonnegative values')
            geometry = {'type': 'Point', 'coordinates': geometry['coordinates'][:2]}
        result.append(
            {
                'type': 'Feature',
                'id': str(feature.get('id', index)),
                'geometry': display_geometry(geometry),
                'properties': {'__viz': {'label': str(label), 'value': value}},
            }
        )
    if not result:
        raise ValueError('no usable features')
    if effect == 'choropleth' and value_field and not found_value_field:
        raise ValueError(f'value field {value_field!r} is absent from every region')
    return {'type': 'FeatureCollection', 'metadata': {'dataCrs': 'wgs84'}, 'features': result}
