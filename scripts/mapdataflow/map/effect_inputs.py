"""Validate and project component inputs before embedding them in a public HTML."""

import math
import re
from datetime import datetime

from mapdataflow.coordinates import display_geometry, require_wgs84
from mapdataflow.data.geometry import spatial_summary, validate_geometry


def finite(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def timestamp(raw):
    if type(raw) in (int, float) and math.isfinite(raw) and int(raw) == raw and abs(raw) <= 8640000000000000:
        return int(raw)
    if isinstance(raw, str) and re.fullmatch(
        r'\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)', raw
    ):
        t = datetime.fromisoformat(raw.replace('Z', '+00:00'))
        return int(round(t.timestamp() * 1000))
    raise ValueError('Track timestamps require epoch milliseconds or ISO 8601 including timezone')


def prepare(
    data,
    effect,
    aggregation='count',
    value_field=None,
    detail_fields=(),
    radar_radius_meters=18000,
    *,
    options=None,
):
    options = options or {}
    groups = {}
    time_field = options.get('timeField')
    track_field = options.get('trackField')
    width_field = options.get('widthField')
    measured = effect == 'column' or effect == 'heat-surface' and options.get('weight') == 'value'
    observed = 0

    if not isinstance(detail_fields, (list, tuple)) or any(
        not isinstance(k, str) or k.startswith('__') for k in detail_fields
    ):
        raise ValueError('detail_fields must be a list of explicit scalar field names')
    if effect != 'flight':
        require_wgs84(data)
    rows = (
        data
        if effect == 'flight'
        else data.get('features')
        if isinstance(data, dict) and data.get('type') == 'FeatureCollection'
        else None
    )
    if not isinstance(rows, list):
        raise ValueError('Expected OD array or effect-compatible FeatureCollection')
    allowed = {'name', 'label', 'category', 'region', 'color'} | set(detail_fields)
    if value_field and (effect in ('hexagon', 'grid') and aggregation != 'count' or measured):
        allowed.add(value_field)
    if width_field:
        allowed.add(width_field)
    if effect == 'track':
        allowed.discard(time_field or 'timestamps')
    points, clean, ids = [], [], set()

    def position(p):
        validate_geometry({'type': 'Point', 'coordinates': p})
        if abs(p[1]) > 85:
            raise ValueError('Effect requires Mercator latitude within 85 degrees')
        return p[:2]

    for i, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError('Each record must be an object')
        identity = row.get('id', i if effect != 'flight' else None)
        if identity is None or isinstance(identity, (bool, list, dict)) or str(identity) in ids:
            raise ValueError('Records require unique scalar IDs')
        ids.add(str(identity))
        props = row if effect == 'flight' else row.get('properties', {})
        if not isinstance(props, dict) or not isinstance(props.get('__viz', {}), dict):
            raise ValueError('Properties must be an object')
        selected = {}
        for key in allowed:
            if key not in props:
                continue
            value = props[key]
            if value is not None and (
                not isinstance(value, (str, int, float, bool))
                or isinstance(value, (int, float))
                and not finite(value)
                and not isinstance(value, bool)
            ):
                raise ValueError('Selected fields must contain finite scalar values or null')
            selected[key] = value
        if selected.get('color') is not None and not re.fullmatch(r'#[0-9a-fA-F]{6}', str(selected['color'])):
            raise ValueError('Color must be #RRGGBB')
        if width_field and (not finite(props.get(width_field)) or props[width_field] < 0):
            raise ValueError('Flight widths need nonnegative numbers')
        if effect == 'flight':
            source, target = position(row.get('source')), position(row.get('target'))
            a, b = [
                [
                    math.cos(math.radians(p[1])) * math.cos(math.radians(p[0])),
                    math.cos(math.radians(p[1])) * math.sin(math.radians(p[0])),
                    math.sin(math.radians(p[1])),
                ]
                for p in (source, target)
            ]
            omega = math.acos(max(-1, min(1, sum(x * y for x, y in zip(a, b)))))
            if math.pi - omega < 1e-5:
                raise ValueError('Antipodal route requires an explicit waypoint')
            for step in range(97):
                t = step / 96
                s, u = (
                    (1 - t, t)
                    if omega < 1e-8
                    else (math.sin((1 - t) * omega) / math.sin(omega), math.sin(t * omega) / math.sin(omega))
                )
                v = [x * s + y * u for x, y in zip(a, b)]
                if abs(math.degrees(math.atan2(v[2], math.hypot(v[0], v[1])))) > 85:
                    raise ValueError('Polar flight requires another renderer')
            points.extend([source, target])
            clean.append({**selected, 'id': str(identity), 'source': source, 'target': target})
        else:
            geometry = row.get('geometry')
            coords, _ = validate_geometry(geometry)
            kind = geometry['type']
            if effect == 'flow':
                if kind not in ('LineString', 'MultiLineString'):
                    raise ValueError('Flow requires line features')
            elif effect == 'track':
                if kind == 'LineString':
                    key = time_field or 'timestamps'
                    raw = props.get(key)
                    if not isinstance(raw, list) or len(raw) != len(coords):
                        raise ValueError('Every track vertex needs a timestamp')
                    times = [timestamp(t) for t in raw]
                    if any(x >= y for x, y in zip(times, times[1:])):
                        raise ValueError('Track timestamps must increase')
                    selected[key] = times
                elif kind == 'Point':
                    entity = props.get(track_field)
                    if not track_field or not (isinstance(entity, str) and entity.strip() or finite(entity)):
                        raise ValueError('Point tracks require a trackField')
                    time = timestamp(
                        props.get(time_field) if time_field else (props.get('__viz') or {}).get('time')
                    )
                    selected[track_field] = entity
                    if time_field:
                        selected[time_field] = time
                    else:
                        selected['__viz'] = {'time': time}
                    groups.setdefault(entity, []).append((time, coords[0][0]))
                else:
                    raise ValueError('Track requires timestamped points or lines')
            elif kind != 'Point':
                raise ValueError('Geometry does not match effect')
            if effect in ('flow', 'track') and kind != 'Point':
                for path in [geometry['coordinates']] if kind == 'LineString' else geometry['coordinates']:
                    if any(abs(a[0] - b[0]) > 180 for a, b in zip(path, path[1:])):
                        raise ValueError('Split paths at the antimeridian')
            if measured:
                v = props.get(value_field) if value_field else (props.get('__viz') or {}).get('value')
                if v is not None:
                    if not finite(v) or v < 0:
                        raise ValueError('Expected nonnegative values or null')
                    observed += 1
                if not value_field:
                    selected['__viz'] = {'value': v}
            for p in coords:
                position(p)
            if effect in ('hexagon', 'grid') and aggregation != 'count':
                value = selected.get(value_field)
                if value is not None and (not finite(value) or value < 0):
                    raise ValueError('Cell metrics require nonnegative finite numbers or null')
            points.extend(coords)
            clean.append(
                {
                    'type': 'Feature',
                    'id': str(identity),
                    'geometry': display_geometry(geometry),
                    'properties': selected,
                }
            )
    if (
        effect in ('hexagon', 'grid')
        and aggregation != 'count'
        and rows
        and not any(value_field in row.get('properties', {}) for row in rows)
    ):
        raise ValueError('Selected metric field does not exist')
    if effect in ('hexagon', 'grid') and points:
        origin = [sum(p[k] for p in points) / len(points) for k in (0, 1)]
        if abs(origin[1]) > 75:
            raise ValueError('Cells require regional data below 75 degrees latitude')
        for p in points:
            x = (p[0] - origin[0]) * 111195.08 * math.cos(math.radians(origin[1]))
            y = (p[1] - origin[1]) * 111195.08
            if abs(p[0] - origin[0]) > 180 or math.hypot(x, y) > 500000:
                raise ValueError('Cells require regional data within 500 km of origin')
    if measured and not observed:
        raise ValueError('No valid metric on input')
    if effect == 'track' and groups:
        if sum(map(len, groups.values())) != len(clean):
            raise ValueError('Use a single track encoding')
        for group in groups.values():
            group.sort()
            if len(group) < 2 or any(
                a[0] >= b[0] or abs(a[1] - b[1]) > 180 for a, b in zip(group, group[1:])
            ):
                raise ValueError('Each entity needs distinct times and a continuous regional path')
    if effect == 'heat-surface':
        if not points:
            raise ValueError('The surface requires point data')
        x, y = zip(*[(p[0] / 360, math.asinh(math.tan(math.radians(p[1]))) / (2 * math.pi)) for p in points])
        metres = 2 * math.pi * 6371008.8 / math.cosh(math.pi * (min(y) + max(y)))
        span = max(max(x) - min(x), max(y) - min(y)) * metres
        radius = options.get('radiusMeters', max(100, span / 11))
        if (
            span > 1000000
            or max(x) - min(x) > 0.5
            or radius < 3 * (span + 2 * radius) / (options.get('resolution', 120) - 1)
        ):
            raise ValueError('Use a regional extent with sufficient resolution for the radius')
    if effect == 'radar':
        angular = radar_radius_meters / 6371008.8
        for lng, lat in points:
            latitude = math.radians(lat)
            for step in range(64):
                bearing = step * math.pi / 32
                next_lat = math.asin(
                    math.sin(latitude) * math.cos(angular)
                    + math.cos(latitude) * math.sin(angular) * math.cos(bearing)
                )
                next_lng = lng + math.degrees(
                    math.atan2(
                        math.sin(bearing) * math.sin(angular) * math.cos(latitude),
                        math.cos(angular) - math.sin(latitude) * math.sin(next_lat),
                    )
                )
                if abs(next_lng) > 180 or abs(math.degrees(next_lat)) > 85:
                    raise ValueError(
                        'Radar range crosses supported map bounds; reduce radius or split the data'
                    )
    bounds = spatial_summary(points)['wrappedBounds'] if points else None
    if bounds and bounds[2] < bounds[0]:
        bounds[2] += 360
    return (
        clean
        if effect == 'flight'
        else {'type': 'FeatureCollection', 'metadata': {'dataCrs': 'wgs84'}, 'features': clean}
    ), bounds
