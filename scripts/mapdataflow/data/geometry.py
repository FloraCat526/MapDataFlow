"""Validate GeoJSON and derive spatial summaries and approximate areas."""

import math

GEO_TYPES = {
    'Point',
    'MultiPoint',
    'LineString',
    'MultiLineString',
    'Polygon',
    'MultiPolygon',
    'GeometryCollection',
}


def validate_geometry(geometry):
    """Validate basic geometry structure; does not certify polygon topology."""
    points, warnings = [], []
    kind = geometry.get('type') if isinstance(geometry, dict) else None
    if not isinstance(kind, str) or kind not in GEO_TYPES:
        raise ValueError('missing or unsupported geometry type')

    def position(p, path):
        if not isinstance(p, list) or len(p) < 2:
            raise ValueError(f'{path}: position must contain at least longitude, latitude')
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in p):
            raise ValueError(f'{path}: all ordinates must be finite numbers')
        lng, lat = p[:2]
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            hint = '; possible reversed longitude/latitude' if -180 <= lat <= 180 and -90 <= lng <= 90 else ''
            raise ValueError(f'{path}: longitude/latitude out of range{hint}')
        points.append([lng, lat])

    def line(coords, path, minimum=2, ring=False):
        if not isinstance(coords, list) or len(coords) < minimum:
            raise ValueError(f'{path}: requires at least {minimum} positions')
        for i, p in enumerate(coords):
            position(p, f'{path}[{i}]')
        if ring and coords[0] != coords[-1]:
            raise ValueError(f'{path}: polygon ring must be closed')
        if ring and len({tuple(p[:2]) for p in coords[:-1]}) < 3:
            raise ValueError(f'{path}: polygon ring needs at least 3 distinct positions')

    def polygon(coords, path):
        if not isinstance(coords, list) or not coords:
            raise ValueError(f'{path}: polygon needs an exterior ring')
        for i, ring in enumerate(coords):
            line(ring, f'{path}[{i}]', 4, True)

    def visit(g, path):
        if not isinstance(g, dict):
            raise ValueError(f'{path}: geometry must be an object')
        kind, coords = g.get('type'), g.get('coordinates')
        if not isinstance(kind, str):
            raise ValueError(f'{path}: geometry type must be a string')
        if kind == 'Point':
            position(coords, path)
        elif kind == 'LineString':
            line(coords, path)
        elif kind == 'Polygon':
            polygon(coords, path)
        elif kind in {'MultiPoint', 'MultiLineString', 'MultiPolygon'}:
            if not isinstance(coords, list) or not coords:
                raise ValueError(f'{path}: {kind} must be nonempty')
            fn = {'MultiPoint': position, 'MultiLineString': line, 'MultiPolygon': polygon}[kind]
            for i, child in enumerate(coords):
                fn(child, f'{path}[{i}]')
        elif kind == 'GeometryCollection':
            children = g.get('geometries')
            if not isinstance(children, list) or not children:
                raise ValueError(f'{path}: GeometryCollection must be nonempty')
            for i, child in enumerate(children):
                visit(child, f'{path}.geometries[{i}]')
        else:
            raise ValueError(f'{path}: unsupported geometry {kind!r}')

    visit(geometry, 'geometry')
    return points, warnings


def spatial_summary(points):
    if not points:
        return {'bounds': None, 'wrappedBounds': None, 'center': None, 'crossesAntimeridian': False}
    lngs = sorted(set(p[0] for p in points))
    lats = [p[1] for p in points]
    gaps = [
        (lngs[(i + 1) % len(lngs)] + (360 if i == len(lngs) - 1 else 0) - lngs[i], i) for i in range(len(lngs))
    ]
    largest, i = max(gaps)
    west, east = lngs[(i + 1) % len(lngs)], lngs[i]
    span = 360 - largest
    center_lng = (west + span / 2 + 180) % 360 - 180
    return {
        'bounds': [min(lngs), min(lats), max(lngs), max(lats)],
        'wrappedBounds': [west, min(lats), east, max(lats)],
        'crossesAntimeridian': west > east,
        'longitudeSpan': span,
        'center': [center_lng, (min(lats) + max(lats)) / 2],
        'zeroZeroVertices': sum(p == [0, 0] for p in points),
        'mercatorClippedVertices': sum(abs(p[1]) > 85.051129 for p in points),
    }


def area_km2(geometry):
    def ring_area(ring):
        total = 0
        for p, q in zip(ring, ring[1:]):
            delta = (math.radians(q[0] - p[0]) + math.pi) % (2 * math.pi) - math.pi
            total += delta * (2 + math.sin(math.radians(p[1])) + math.sin(math.radians(q[1])))
        return abs(total) * 6371.0088**2 / 2

    def polygon_area(coords):
        return max(0, ring_area(coords[0]) - sum(ring_area(ring) for ring in coords[1:]))

    kind = geometry['type']
    if kind == 'Polygon':
        return polygon_area(geometry['coordinates'])
    if kind == 'MultiPolygon':
        return sum(polygon_area(p) for p in geometry['coordinates'])
    if kind == 'GeometryCollection':
        return sum(area_km2(g) for g in geometry['geometries'])
    return 0


def geometry_parts(geometry):
    """Yield atomic geometry parts without changing source geometry or feature IDs."""
    kind = geometry['type']
    if kind == 'GeometryCollection':
        for child in geometry['geometries']:
            yield from geometry_parts(child)
    elif kind.startswith('Multi'):
        for coordinates in geometry['coordinates']:
            yield {'type': kind[5:], 'coordinates': coordinates}
    else:
        yield geometry
