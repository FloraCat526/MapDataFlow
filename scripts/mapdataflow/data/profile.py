"""Profile local geographic data without network calls or coordinate conversion."""

import hashlib
import json
from collections import Counter

from mapdataflow.data.fields import (
    inspect_fields,
    missing,
    number,
    parse_time,
    safe_json,
)
from mapdataflow.data.geometry import (
    area_km2,
    geometry_parts,
    spatial_summary,
    validate_geometry,
)
from mapdataflow.data.source import declared_crs, load_input, normalize_crs


def visualization_candidates(features, roles, part_counts, duplicate_locations):
    """Unranked structural candidates; the agent still decides intent and units."""
    result = []

    def add(kind, status, reason, requires=()):
        result.append(
            {
                'type': kind,
                'status': status,
                'available': status == 'eligible',
                'requires': list(requires),
                'reason': reason,
            }
        )

    def metric_state(kind):
        relevant = [f for f in features if any(g['type'] == kind for g in geometry_parts(f['geometry']))]
        values = [f['properties']['__viz']['value'] for f in relevant]
        nums = [v for v in values if v is not None]
        if not roles['value']:
            return 'needs-transform', ['value-field'], nums
        if not nums:
            return 'blocked', ['finite-metric-on-valid-geometry'], nums
        return 'eligible', [], nums

    if part_counts['Point']:
        add(
            'points',
            'eligible',
            'Show locations. Use colorBy category for groups or value for a measured indicator.',
        )
        status, requires, values = metric_state('Point')
        add(
            'column',
            'needs-transform' if values and min(values) < 0 else status,
            'One column per point requires a comparable, nonnegative value and a height scale.',
            ['nonnegative-measure'] if values and min(values) < 0 else requires,
        )
        for effect in ('grid', 'hexagon', 'heat-surface'):
            add(
                effect,
                'needs-transform',
                'Confirm regional extent, aggregation and distance scale.',
                ['regional-extent', 'metric-or-count', 'spatial-scale'],
            )
        if roles['time']:
            add(
                'track',
                'needs-transform',
                'Group observations by entity with distinct timestamps.',
                ['entity-id', 'verified-timestamps'],
            )
        if values and min(values) < 0:
            status, requires = 'needs-transform', ['explicit-absolute-value-with-sign-encoding']
        add(
            'bubble',
            status,
            'Area requires a nonnegative magnitude. Signed data needs an explicit transform and a separate sign channel; missing values stay separate.',
            requires,
        )
        add(
            'cluster',
            'needs-transform',
            'Repeated point locations detected; retain access to all entities.'
            if duplicate_locations
            else 'Assess overlap at the intended viewport; feature count alone does not determine suitability.',
            ['confirm-point-grain-and-view-overlap'],
        )
        add(
            'heatmap',
            'needs-transform',
            'Choose count density or valid nonnegative contribution weights explicitly; temperature and rates are not additive contributions.',
            ['confirm-count-grain-or-nonnegative-contribution'],
        )
        add(
            'pulse',
            'needs-transform',
            "Optional emphasis for selected events or the user's visual preference; not a default analytical recommendation.",
            ['confirm-emphasis-meaning'],
        )
    if part_counts['LineString']:
        add(
            'line',
            'eligible',
            'Render existing vertices; distinguish actual paths from OD relations and do not invent direction or timestamps.',
        )
        add(
            'flow',
            'needs-transform',
            'Animate the direction of an existing line. Verify vertex order.',
            ['confirm-direction'],
        )
    if part_counts['Polygon']:
        add(
            'fill',
            'eligible',
            'Show known areas with constant or category fill; color must not imply a numeric metric.',
        )
        status, requires, values = metric_state('Polygon')
        add(
            'extrusion',
            'needs-transform' if values and min(values) < 0 else status,
            'Raise polygons by a nonnegative metric. Use fill and colorBy value for signed changes.',
            ['nonnegative-measure'] if values and min(values) < 0 else requires,
        )
    for role in ('category', 'time'):
        if roles[role]:
            add(
                f'{role}-filter',
                'eligible',
                'Use the bound source field; a time field alone does not imply a trajectory.',
            )
            result[-1]['field'] = roles[role]
    return result


def profile(
    path,
    out_dir,
    crs=None,
    fields=None,
    sheet=None,
    *,
    delimiter=None,
    decimal_separator='.',
    thousands_separator=None,
    time_unit=None,
    crs_override_reason=None,
    number_format_fields=None,
):
    if decimal_separator not in {'.', ','} or (
        thousands_separator is not None
        and (
            len(thousands_separator) != 1
            or thousands_separator == decimal_separator
            or thousands_separator.isalnum()
        )
    ):
        raise ValueError('Use decimal . or , and a distinct single-character grouping separator.')
    if time_unit not in {None, 'seconds', 'milliseconds'}:
        raise ValueError('Time unit must be seconds or milliseconds.')
    if crs_override_reason is not None and (not crs or not crs_override_reason.strip()):
        raise ValueError('A CRS correction requires --crs and a nonempty source-based reason.')
    rows, root, source = load_input(path, sheet, delimiter)
    fields = fields or {}
    source['parsing'] = {
        'decimalSeparator': decimal_separator,
        'thousandsSeparator': thousands_separator,
        'timeUnit': time_unit,
        'numberFormatFields': number_format_fields,
    }
    source['fileName'] = path.name
    source['sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
    warnings = []
    props = [
        r.get('properties') or {} if source['format'] == 'geojson' and isinstance(r, dict) else r
        for r in rows
    ]
    stats, candidates = inspect_fields(
        props, decimal_separator, thousands_separator, time_unit, fields.get('time'), number_format_fields
    )
    if number_format_fields is not None and (
        not isinstance(number_format_fields, (list, tuple))
        or any(f not in stats for f in number_format_fields)
    ):
        raise ValueError('Each --number-format-field must name an existing column.')

    def field_number(value, field):
        use_format = number_format_fields is None or field in number_format_fields
        return number(
            value, decimal_separator if use_format else '.', thousands_separator if use_format else None
        )

    roles = {}
    fields = fields or {}
    for role in ('lng', 'lat', 'value', 'label', 'category', 'time'):
        override = fields.get(role)
        if override is not None and override not in stats:
            raise ValueError(f'Unknown --{role}-field {override!r}; available fields: {list(stats)}')
        roles[role] = (
            override
            if override is not None
            else (candidates[role][0] if role != 'value' and len(candidates[role]) == 1 else None)
        )
    if roles['lng'] and roles['lng'] == roles['lat']:
        raise ValueError('Longitude and latitude must use different fields.')
    candidates['value'] = [
        f for f in candidates['value'] if f not in {roles['lng'], roles['lat'], roles['time']}
    ]
    if candidates['value'] and not roles['value']:
        warnings.append(
            'numeric_value_unbound: select a meaningful metric with --value-field; identifiers are excluded from suggestions'
        )
    declared = declared_crs(root)
    declared_datum = normalize_crs(declared)
    legacy_crs = root.get('crs') if root is not None else None
    legacy_datum = normalize_crs(legacy_crs)
    declarations_disagree = legacy_datum is not None and legacy_datum != declared_datum
    data_crs = crs or declared_datum or ('wgs84' if root is not None else 'unknown')
    if declared is not None:
        source['declaredCrs'] = declared
        if declarations_disagree:
            source['legacyCrs'] = legacy_crs
        if declared_datum != 'wgs84' or (legacy_datum is not None and legacy_datum != 'wgs84'):
            warnings.append(
                'non_rfc7946_crs: source declares a non-WGS84 or unrecognized CRS; source coordinates retained'
            )
        if declarations_disagree or (crs and declared_datum != crs):
            if crs_override_reason:
                source['crsResolution'] = {
                    'action': 'correct-declaration',
                    'reason': crs_override_reason.strip(),
                    'target': crs,
                    'coordinatesConverted': False,
                }
                warnings.append(
                    'crs_declaration_corrected: source-based correction recorded; no coordinates converted'
                )
            else:
                data_crs = 'unknown'
                source['crsResolution'] = {'action': 'unresolved', 'requested': crs}
                if declarations_disagree:
                    warnings.append(
                        'crs_conflict: metadata.dataCrs and top-level crs disagree; verify the source datum before correcting the declarations'
                    )
                else:
                    warnings.append(
                        'crs_conflict: source and --crs disagree; transform coordinates or supply --crs-override-reason for a verified metadata correction'
                    )
    if data_crs == 'unknown':
        warnings.append(
            'unknown_crs: numeric coordinate ranges cannot identify WGS84, GCJ-02 or BD-09; establish source provenance'
        )
    invalid, features, all_points = [], [], []
    geom_counts, seen_records, seen_points, seen_ids = Counter(), Counter(), Counter(), Counter()
    part_counts = Counter()
    coordinate_missing = root is None and not (roles['lng'] and roles['lat'])
    for index, row in enumerate(rows, 1):
        reasons = []
        if not isinstance(row, dict):
            invalid.append({'row': index, 'reasons': ['record must be an object']})
            continue
        original_props = row.get('properties') if root is not None else row
        if original_props is None:
            original_props = {}
        if not isinstance(original_props, dict):
            invalid.append({'row': index, 'reasons': ['properties must be an object or null']})
            continue
        nonfinite = []
        properties = safe_json(original_props, nonfinite)
        if nonfinite:
            warnings.append(
                f'nonfinite_properties: row {index} converted nonfinite values to null at {", ".join(nonfinite[:4])}'
            )
        canonical_row = json.dumps(
            safe_json(row, []), sort_keys=True, ensure_ascii=False, separators=(',', ':')
        )
        row_hash = hashlib.sha256(canonical_row.encode('utf-8')).hexdigest()[:20]
        seen_records[row_hash] += 1
        if root is not None:
            if row.get('type') != 'Feature':
                reasons.append('FeatureCollection item must have type Feature')
            geometry = row.get('geometry')
        else:
            geometry = None
            if row.get('__parse_error'):
                reasons.append(row['__parse_error'])
            if coordinate_missing:
                reasons.append('longitude/latitude fields unavailable or ambiguous')
            else:
                lng, lat = (
                    field_number(row.get(roles['lng']), roles['lng']),
                    field_number(row.get(roles['lat']), roles['lat']),
                )
                for role, value in (('lng', lng), ('lat', lat)):
                    if value is None:
                        raw = row.get(roles[role])
                        reasons.append(f'{role}: {"missing" if missing(raw) else "not a finite number"}')
                if lng is not None and lat is not None:
                    geometry = {'type': 'Point', 'coordinates': [lng, lat]}
        points = []
        if not reasons:
            try:
                points, geometry_warnings = validate_geometry(geometry)
                warnings.extend(geometry_warnings)
            except ValueError as exc:
                reasons.append(str(exc))
        if reasons:
            invalid.append({'row': index, 'sourceId': row.get('id'), 'reasons': reasons})
            continue
        label = properties.get(roles['label']) if roles['label'] else None
        category = properties.get(roles['category']) if roles['category'] else None
        time_value = properties.get(roles['time']) if roles['time'] else None
        if '__viz' in properties:
            backup = '__source_viz'
            while backup in properties:
                backup = '_' + backup
            properties[backup] = properties['__viz']
        if root is not None and 'id' in row:
            backup = '__source_feature_id'
            while backup in properties:
                backup = '_' + backup
            properties[backup] = safe_json(row['id'], [])
        properties['__viz'] = {
            'value': field_number(properties.get(roles['value']), roles['value']) if roles['value'] else None,
            'label': str(label) if not missing(label) else f'Record {index}',
            'category': str(category) if not missing(category) else None,
            'time': parse_time(time_value, time_unit),
        }
        fid = f'f_{row_hash}'
        seen_ids[fid] += 1
        if seen_ids[fid] > 1:
            fid += f'_{seen_ids[fid]}'
        features.append({'type': 'Feature', 'id': fid, 'geometry': geometry, 'properties': properties})
        geom_counts[geometry['type']] += 1
        all_points.extend(points)
        for part in geometry_parts(geometry):
            part_counts[part['type']] += 1
            if part['type'] == 'Point':
                seen_points[tuple(part['coordinates'][:2])] += 1
    if not rows:
        status = 'needs_coordinates'
        warnings.append('empty_dataset: no records found')
    elif coordinate_missing:
        status = 'needs_geocoding' if candidates['address'] else 'needs_coordinates'
    elif not features:
        status = 'needs_coordinates'
    elif data_crs == 'unknown':
        status = 'needs_crs'
    else:
        status = 'ready'
    spatial = spatial_summary(all_points)
    if spatial.get('zeroZeroVertices'):
        warnings.append(
            'zero_zero: (0,0) was retained; verify whether it represents a real location or a missing-value sentinel'
        )
    if spatial.get('mercatorClippedVertices'):
        warnings.append(
            'mercator_latitude_limit: valid polar coordinates may be clipped by Web Mercator basemaps'
        )
    if spatial['crossesAntimeridian']:
        warnings.append(
            'antimeridian: use wrappedBounds or explicit longitude wrapping; naive bounds will zoom to most of the world'
        )
    if roles['value']:
        value_stats = stats[roles['value']]
        if value_stats['missing'] or value_stats['numericInvalid']:
            warnings.append(
                'metric_gaps: missing/nonfinite/nonnumeric values remain null and must not be mapped to zero'
            )
        if value_stats['quantiles'] and value_stats['quantiles']['min'] < 0:
            warnings.append(
                'signed_metric: use diverging color or explicit positive/negative channels; negative values cannot define radius'
            )
    if roles['time']:
        times = [f['properties']['__viz']['time'] for f in features]
        if any(t is None for t in times):
            warnings.append(
                'time_gaps: unparseable or missing timestamps remain null; epoch units and ambiguous dates need an explicit parser'
            )
    duplicate_locations = sum(n - 1 for n in seen_points.values())
    recommendations = visualization_candidates(features, roles, part_counts, duplicate_locations)
    if duplicate_locations:
        warnings.append(
            'overlapping_locations: multiple point parts share coordinates; preserve entity access and confirm counting grain before aggregation'
        )
    if part_counts['Polygon']:
        warnings.append(
            'polygon_validation_scope: ring structure and coordinate values checked; self-intersection/topology and ring orientation not certified'
        )
        spatial['approxPolygonAreaKm2'] = (
            sum(area_km2(f['geometry']) for f in features) if data_crs == 'wgs84' else None
        )
        spatial['areaMethod'] = (
            'spherical estimate, Earth radius 6371.0088 km; holes subtracted; not suitable for legal measurement'
            if data_crs == 'wgs84'
            else 'not calculated for unverified/non-WGS84 datum'
        )
    warnings = list(dict.fromkeys(warnings))
    counts = {
        'inputRecords': len(rows),
        'validFeatures': len(features),
        'invalidRecords': len(invalid),
        'geometryTypes': dict(geom_counts),
        'geometryParts': dict(part_counts),
        'vertices': len(all_points),
        'duplicateRecords': sum(n - 1 for n in seen_records.values()),
        'duplicatePointLocations': duplicate_locations,
        'uniquePointLocations': len(seen_points),
    }
    metadata = {
        'schemaVersion': 1,
        'status': status,
        'dataCrs': data_crs,
        'roles': roles,
        'warnings': warnings,
        'source': source,
    }
    metric_values = [
        abs(f['properties']['__viz']['value'])
        for f in features
        if f['geometry']['type'] == 'Point' and f['properties']['__viz']['value'] is not None
    ]
    max_abs = max(metric_values, default=0)
    tiny_count = sum(0 < v < max_abs * (2 / 28) ** 2 for v in metric_values)
    visual_hints = {
        'bubble': {
            'referenceMaxRadiusPx': 28,
            'belowTwoPixels': tiny_count,
            'positionMarkersRecommended': tiny_count > 0,
        }
    }
    result = {
        'visualHints': visual_hints,
        **metadata,
        'roleCandidates': candidates,
        'counts': counts,
        'invalidRows': invalid,
        'fields': stats,
        'spatial': spatial,
        'recommendations': recommendations,
    }
    collection = {'type': 'FeatureCollection', 'metadata': metadata, 'features': features}
    out_dir.mkdir(parents=True, exist_ok=True)
    for name in ('profile.json', 'normalized.geojson'):
        if (out_dir / name).resolve() == path.resolve():
            raise ValueError('Output path would overwrite the input file; choose another --out-dir.')
    for name, data in (('profile.json', result), ('normalized.geojson', collection)):
        destination = out_dir / name
        destination.write_text(
            json.dumps(safe_json(data, []), ensure_ascii=False, indent=2, allow_nan=False) + '\n',
            encoding='utf-8',
        )
    return result
