"""Shared validation and minimal data projection for GL and vendor HTML maps."""

import math

from mapdataflow.coordinates import display_geometry, require_wgs84
from mapdataflow.data.geometry import validate_geometry
from mapdataflow.errors import BuildError
from mapdataflow.map.spec import EFFECT_KEYS, validate_color, validate_point_style

EFFECTS = {
    'category-points': {'Point'},
    'point-color': {'Point'},
    'points': {'Point'},
    'bubble': {'Point'},
    'cluster': {'Point'},
    'heatmap': {'Point'},
    'line': {'LineString', 'MultiLineString'},
    'fill': {'Polygon', 'MultiPolygon'},
    'extrusion': {'Polygon', 'MultiPolygon'},
}


def prepare_map(data, spec, basemap_type, *, native=False):
    """Validate the statistical contract once. Never pass arbitrary source fields to HTML."""
    layout = spec.get('layout', 'explore')
    aggregation = spec.get('aggregation', 'none')
    if not isinstance(spec.get('showRecords', False), bool):
        raise BuildError(
            'PRESENTATION_CONFIG',
            'showRecords must be boolean.',
            'Use false for dense grids or route networks.',
        )
    detail_fields = spec.get('detailFields', [])
    if layout not in ('explore', 'presentation', 'report') or aggregation not in ('none', 'sum', 'mean'):
        raise BuildError(
            'PRESENTATION_CONFIG',
            'Invalid layout or aggregation.',
            'Use explore/presentation/report; aggregation none/sum/mean must match metric semantics.',
        )
    if not isinstance(detail_fields, list) or any(
        not isinstance(d, dict)
        or set(d) - {'field', 'label'}
        or not isinstance(d.get('field'), str)
        or not isinstance(d.get('label', d.get('field')), str)
        or d['field'] == '__viz'
        for d in detail_fields
    ):
        raise BuildError(
            'DETAIL_FIELDS',
            'detailFields must explicitly name display fields.',
            'Use an array of {field, label}; only necessary scalar fields are embedded.',
        )
    if len({d['field'] for d in detail_fields}) != len(detail_fields):
        raise BuildError('DETAIL_FIELDS', 'Duplicate detail fields.', 'Select each display field once.')
    if any(
        key in spec and not isinstance(spec[key], str)
        for key in ('dataDescription', 'subtitle', 'recordLabel', 'metricLabel')
    ):
        raise BuildError(
            'SPEC_TEXT',
            'dataDescription and subtitle must be text.',
            'Separate dataset context from effect-specific descriptions.',
        )
    if (
        data.get('type') != 'FeatureCollection'
        or not isinstance(data.get('features'), list)
        or not data['features']
    ):
        raise BuildError(
            'EMPTY_DATA',
            'No features to render.',
            'Profile the source and inspect invalidRows or the active filter.',
        )
    require_wgs84(data)
    if not isinstance(spec.get('title'), str) or not isinstance(spec.get('description'), str):
        raise BuildError(
            'SPEC_DESCRIPTION_REQUIRED',
            'Spec requires title and description explaining the actual data and choice.',
            'Add string title and description fields.',
        )
    # Explicitly project presentation fields; unrelated source properties stay local.
    clean, points, ids = [], [], set()
    for f in data['features']:
        if not isinstance(f, dict) or not isinstance(f.get('id'), str) or f['id'] in ids:
            raise BuildError(
                'FEATURE_ID',
                'Unique normalized feature IDs required.',
                'Run profile_geo.py and preserve its normalized IDs.',
            )
        ids.add(f['id'])
        try:
            coords, _ = validate_geometry(f.get('geometry'))
        except ValueError:
            raise BuildError(
                'INVALID_GEOMETRY',
                'A feature has invalid geometry.',
                'Inspect profile invalidRows; fix coordinates or ring structure.',
            ) from None
        points.extend(coords)
        props = f.get('properties') or {}
        if not isinstance(props, dict) or not isinstance(props.get('__viz', {}), dict):
            raise BuildError(
                'VIZ_FIELDS',
                'Normalized properties.__viz must be an object.',
                'Run profile_geo.py to bind display fields.',
            )
        viz = props.get('__viz', {})
        if any(viz.get(k) is not None and not isinstance(viz[k], str) for k in ('label', 'category', 'time')):
            raise BuildError(
                'VIZ_FIELDS',
                'Display label/category/time must be strings or null.',
                'Use normalized __viz fields from profile_geo.py.',
            )
        value = viz.get('value')
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
        ):
            raise BuildError(
                'VIZ_VALUE',
                'Normalized metric must be a finite number or null.',
                'Normalize numeric strings explicitly; preserve zero and represent missing values as null.',
            )
        details = []
        for d in detail_fields:
            value = props.get(d['field'])
            if value is not None and (
                not isinstance(value, (str, int, float, bool))
                or isinstance(value, float)
                and not math.isfinite(value)
            ):
                raise BuildError(
                    'DETAIL_FIELDS',
                    'Detail values must be finite scalars.',
                    'Select scalar fields; do not embed nested objects.',
                )
            details.append({'label': d.get('label', d['field']), 'value': value})
        clean.append(
            {
                'type': 'Feature',
                'id': f['id'],
                'geometry': display_geometry(f['geometry']),
                'properties': {
                    '__viz': {k: viz.get(k) for k in ('value', 'label', 'category', 'time')},
                    'details': details,
                },
            }
        )
    if any(not any(d['field'] in (f.get('properties') or {}) for f in data['features']) for d in detail_fields):
        raise BuildError(
            'DETAIL_FIELDS',
            'A selected detail field does not exist.',
            'Use field names from the input profile.',
        )
    if basemap_type != 'vector' and any(abs(point[1]) > 85.051129 for point in points):
        raise BuildError(
            'BASEMAP_PROJECTION',
            'XYZ imagery and DEM terrain require Mercator coordinates within ±85.051129°.',
            'Use a supported globe/polar renderer for polar data or select a suitable geographic subset.',
        )
    if not isinstance(spec.get('alternatives', []), list) or any(
        not isinstance(alt, dict) for alt in spec.get('alternatives', [])
    ):
        raise BuildError(
            'SPEC_ALTERNATIVES',
            'Alternatives must be an array of objects.',
            'Provide an effect and its explicit mapping in each alternative.',
        )
    for config in [spec, *spec.get('alternatives', [])]:
        if 'heatIntensity' in config and (
            not isinstance(config['heatIntensity'], (int, float))
            or isinstance(config['heatIntensity'], bool)
            or not 0 < config['heatIntensity'] <= 10
        ):
            raise BuildError(
                'HEAT_INTENSITY', 'heatIntensity must be in (0, 10].', 'Use a positive finite number up to 10.'
            )
    allowed = sorted(EFFECT_KEYS)
    base = {k: spec[k] for k in allowed if k in spec}
    configs = [base]
    for alt in spec.get('alternatives', []):
        # Alternative mappings must be explicit; do not inherit heat or height semantics.
        configs.append(
            {
                **{k: base[k] for k in ('title', 'sourceLabel', 'unit') if k in base},
                **{k: alt[k] for k in allowed if k in alt},
            }
        )
    values = [f['properties']['__viz']['value'] for f in clean]
    nums = [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)]
    if aggregation != 'none' and (not nums or not spec.get('unit')):
        raise BuildError(
            'METRIC_REQUIRED',
            'Aggregation requires finite metrics and unit.',
            'Choose sum only for additive metrics, mean only for meaningful unweighted means.',
        )
    for c in configs:
        if 'outlineMode' in c and (c.get('effect') != 'fill' or c['outlineMode'] not in ('fixed', 'adaptive')):
            raise BuildError('OUTLINE_MODE', 'Invalid area outline style.', 'Use fixed or adaptive for fill.')
        effect = c.get('effect')
        if (
            not isinstance(effect, str)
            or effect not in EFFECTS
            or any(f['geometry']['type'] not in EFFECTS[effect] for f in clean)
        ):
            raise BuildError(
                'GEOMETRY_EFFECT_MISMATCH',
                'Effect and geometries do not match; transform or select the intended geometry layer first.',
                'Select the intended geometry layer or change the effect.',
            )
        if effect == 'category-points' and c.setdefault('colorBy', 'category') != 'category':
            raise BuildError(
                'CATEGORY_COLOR_REQUIRED',
                'Category points require categorical color.',
                'Set colorBy to category or use point-color for numeric color.',
            )
        # Native line and polygon overlays support opacity independently of scatter point style.
        if native and c.get('effect') in ('line', 'fill'):
            validate_point_style({k: v for k, v in c.items() if k != 'opacity'})
        else:
            validate_point_style(c)
        if c.get('blendMode') == 'additive' and any(
            abs(f['geometry']['coordinates'][1]) > 85.051129 for f in clean
        ):
            raise BuildError(
                'POINT_PROJECTION',
                'Additive points require Mercator latitudes within ±85.051129°.',
                'Use globe mode for polar data or choose normal circle rendering.',
            )
        for key in ('maxRadius', 'heatRadius', 'lineWidth'):
            if key in c and (
                isinstance(c[key], bool)
                or not isinstance(c[key], (float, int))
                or not math.isfinite(c[key])
                or not 0 < c[key] <= 100
            ):
                raise BuildError(
                    'VISUAL_SIZE',
                    'Visual sizes must be finite in (0, 100].',
                    'Provide positive pixel sizes up to 100; preserve numeric encoding.',
                )
        if any(k in c and not isinstance(c[k], str) for k in ('title', 'description', 'sourceLabel', 'unit')):
            raise BuildError(
                'SPEC_TEXT',
                'Title, description, sourceLabel and unit must be strings.',
                'Use human-readable text for these fields.',
            )
        color_by = validate_color(c, clean)
        metric = (
            effect in {'bubble', 'extrusion', 'point-color'}
            or color_by == 'value'
            or (effect == 'heatmap' and c.get('weight') == 'value')
        )
        if metric and (not nums or not c.get('unit')):
            raise BuildError(
                'METRIC_REQUIRED',
                'Metric effects require finite values and a unit (dimensionless metrics may say dimensionless).',
                'Bind --value-field and unit; use points or fill with colorBy constant/category when no metric exists.',
            )
        if effect == 'heatmap' and c.get('weight') not in {'count', 'value'}:
            raise BuildError(
                'HEAT_WEIGHT_REQUIRED',
                'Heatmap requires explicit count or value weight.',
                'Set weight to count or value with appropriate semantics.',
            )
        if effect == 'bubble' and any(v < 0 for v in nums) and c.get('sizeMode') != 'absolute':
            raise BuildError(
                'SIGNED_SIZE',
                'Signed bubbles require explicit absolute size with sign encoding.',
                'Use sizeMode absolute with sign color or a diverging point-color map.',
            )
        if (effect == 'extrusion' or (effect == 'heatmap' and c.get('weight') == 'value')) and any(
            v < 0 for v in nums
        ):
            raise BuildError(
                'NEGATIVE_WEIGHT',
                'Negative height/heat contribution is unsupported.',
                'Use a signed color map instead of negative height or density.',
            )
        if effect == 'extrusion':
            scale = c.get('heightScale')
            if (
                isinstance(scale, bool)
                or not isinstance(scale, (float, int))
                or not math.isfinite(scale)
                or scale <= 0
                or any(not math.isfinite(v * scale) for v in nums)
            ):
                raise BuildError(
                    'HEIGHT_SCALE',
                    'Extrusion needs finite positive metres-per-unit heightScale and finite heights.',
                    'Specify a finite positive heightScale and verify the derived heights.',
                )
    return clean, points, configs
