"""Export MapLibre effects with embedded component and data; no build step required."""

import html
import json
import math
import re
from pathlib import Path

from mapdataflow.basemap import normalize_basemap
from mapdataflow.errors import BuildError
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.map.bundle import bundle_effects
from mapdataflow.map.maplibre_inputs import prepare
from mapdataflow.map.maplibre_locale import translate
from mapdataflow.paths import ROOT

EFFECT_OPTIONS = {
    'flight': set(),
    'pulse': set(),
    'radar': {'radiusMeters', 'period', 'sweepAngle', 'opacity', 'color'},
    'hexagon': {'cellSize', 'aggregation', 'valueField', 'heightScale'},
}
COMMON_OPTIONS = {'effect', 'provider', 'title', 'theme', 'locale', 'detailFields', 'basemap'}
OPTION_NAMES = {
    'detailFields': 'detail_fields',
    'radiusMeters': 'radius_meters',
    'period': 'scan_period',
    'sweepAngle': 'sweep_angle',
    'cellSize': 'cell_size',
    'valueField': 'value_field',
    'heightScale': 'height_scale',
}


def build_from_spec(data_path, spec, out, *, overwrite):
    effect = spec['effect']
    if set(spec) - COMMON_OPTIONS - EFFECT_OPTIONS[effect]:
        raise BuildError(
            'UNSUPPORTED_VISUAL_OPTIONS',
            'Unexpected options for the selected effect.',
            'Check references/map-components.md for the component input and options.',
        )
    options = {OPTION_NAMES.get(key, key): value for key, value in spec.items() if key != 'provider'}
    path = build(data_path, out, overwrite=overwrite, **options)
    return {
        'html': str(path.resolve()),
        'provider': 'maplibre',
        'effects': [effect],
        'rendererOwner': 'third-party' if effect == 'flight' else 'provider-native',
        'verification': 'pending-browser',
    }


def build(
    data_path,
    out,
    *,
    effect,
    title='地图可视化',
    theme='dark',
    cell_size=500,
    aggregation='count',
    value_field=None,
    height_scale=10,
    radius_meters=18000,
    scan_period=6000,
    sweep_angle=100,
    opacity=0.58,
    color='#38bdf8',
    detail_fields=(),
    locale='zh-CN',
    basemap=None,
    overwrite=False,
):
    check_output(out, data_path, overwrite=overwrite)
    if not isinstance(title, str):
        raise ValueError('Title must be text')
    if locale not in ('zh-CN', 'en') or theme not in ('dark', 'light'):
        raise ValueError('Unsupported locale or theme')
    if effect not in EFFECT_OPTIONS:
        raise ValueError('Unknown effect')
    if effect == 'hexagon':
        if aggregation not in ('count', 'sum', 'mean') or aggregation != 'count' and not value_field:
            raise ValueError('Metric aggregation requires value_field')
        if any(
            isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v)
            for v in (cell_size, height_scale)
        ):
            raise ValueError('Sizes must be finite numbers')
        if not 10 <= cell_size <= 50000 or not 0 < height_scale < float('inf'):
            raise ValueError('Invalid cell size or height scale')
    if effect == 'radar' and (
        not isinstance(radius_meters, (int, float))
        or isinstance(radius_meters, bool)
        or not math.isfinite(radius_meters)
        or not 100 <= radius_meters <= 100000
        or not isinstance(scan_period, (int, float))
        or isinstance(scan_period, bool)
        or not math.isfinite(scan_period)
        or not 2000 <= scan_period <= 30000
    ):
        raise ValueError('Radar radius must be 100–100000 metres and scan period 2000–30000 milliseconds')
    if effect == 'radar':
        if (
            isinstance(sweep_angle, bool)
            or not isinstance(sweep_angle, (int, float))
            or not math.isfinite(sweep_angle)
            or not 10 <= sweep_angle <= 180
        ):
            raise ValueError('Radar sweepAngle must be 10–180 degrees')
        if (
            isinstance(opacity, bool)
            or not isinstance(opacity, (int, float))
            or not math.isfinite(opacity)
            or not 0 <= opacity <= 1
        ):
            raise ValueError('Radar opacity must be 0–1')
        if not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
            raise ValueError('Radar color must be #RRGGBB')
    basemap = normalize_basemap(basemap, theme=theme)
    data = json.loads(Path(data_path).read_text())
    if effect == 'flight' and not isinstance(data, list):
        raise ValueError('flight expects normalized OD rows; see references/maplibre-effects.md')
    if effect in ('pulse', 'radar', 'hexagon') and (
        not isinstance(data, dict) or data.get('type') != 'FeatureCollection'
    ):
        raise ValueError('Expected GeoJSON FeatureCollection')
    data, bounds = prepare(
        data, effect, aggregation, value_field, detail_fields, radar_radius_meters=radius_meters
    )
    config = inline_json(
        {
            'basemap': basemap,
            'bounds': bounds,
            'locale': locale,
            'effect': effect,
            'title': title,
            'theme': theme,
            'data': data,
            'cellSize': cell_size,
            'aggregation': aggregation,
            'valueField': value_field,
            'heightScale': height_scale,
            'radiusMeters': radius_meters,
            'scanPeriod': scan_period,
            'sweepAngle': sweep_angle,
            'opacity': opacity,
            'color': color,
        }
    )
    module = bundle_effects(ROOT)
    license_text = (ROOT / 'LICENSE').read_text()
    doc = read_template('map/maplibre')
    doc = translate(doc, locale)
    replacements = {
        '__LICENSE__': license_text,
        '__TITLE__': html.escape(title),
        '__CONFIG__': config,
        '__MODULE__': module,
        '__DECK__': '<script src="https://unpkg.com/deck.gl@9.1.14/dist.min.js"></script>'
        if effect == 'flight'
        else '',
    }
    doc = substitute(doc, replacements)
    write_html(out, doc, overwrite=overwrite)
    return Path(out)
