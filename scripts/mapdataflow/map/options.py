"""Visual fields shared by the JS and single-file map APIs."""

import json
import math
import re

from mapdataflow.errors import BuildError
from mapdataflow.paths import SRC

_SCHEMA = json.loads((SRC / 'map/options.json').read_text(encoding='utf-8'))
OPTIONS = _SCHEMA['effects']


def _valid(rule, v):
    if isinstance(rule, list):
        return v in rule
    if rule == 'zoomRadius':
        return (
            isinstance(v, list)
            and 2 <= len(v) <= 25
            and all(
                isinstance(pair, list)
                and len(pair) == 2
                and type(pair[0]) in (int, float)
                and 0 <= pair[0] <= 24
                and (not i or pair[0] > v[i - 1][0])
                and type(pair[1]) in (int, float)
                and 0 < pair[1] <= 100
                for i, pair in enumerate(v)
            )
        )
    if rule == 'boolean':
        return isinstance(v, bool)
    if rule == 'field':
        return (
            isinstance(v, str)
            and v.strip()
            and not v.startswith('__')
            and v not in ('constructor', 'prototype')
        )
    if rule == 'color':
        return isinstance(v, str) and re.fullmatch(r'#[a-fA-F0-9]{6}', v)
    if rule == 'colors':
        return isinstance(v, list) and 2 <= len(v) <= 12 and all(_valid('color', c) for c in v)
    return (
        type(v) in (int, float)
        and math.isfinite(v)
        and (not rule.get('integer') or int(v) == v)
        and (v > rule['min'] if rule.get('exclusive') else v >= rule['min'])
        and v <= rule.get('max', math.inf)
    )


def check_options(effect, spec):
    def invalid(key):
        raise BuildError(
            'UNSUPPORTED_VISUAL_OPTIONS',
            f'Invalid {effect} option {key}.',
            'Check the effect, field and range in references/map-components.md.',
        )

    for key, value in spec.items():
        if key not in OPTIONS[effect]:
            if key in _SCHEMA['options'] and key not in (
                'color',
                'lineWidth',
                'weight',
                'heightScale',
                'opacity',
            ):
                invalid(key)
            continue
        if not _valid(_SCHEMA['options'][key], value):
            invalid(key)
    if effect == 'radar' and (
        spec.get('radiusMeters', 18000) < 100
        or not 2000 <= spec.get('period', 6000) <= 30000
        or spec.get('opacity', 0.58) <= 0
    ):
        invalid('radiusMeters/period/opacity')
    if effect == 'heat-surface' and (
        not spec.get('weight') or spec.get('weight') == 'count' and spec.get('valueField')
    ):
        invalid('weight')
    if effect == 'bubble' and spec.get('sizeMode', 'nonnegative') not in ('nonnegative', 'absolute'):
        invalid('sizeMode')
    if (
        effect == 'line'
        and any(k in spec for k in ('minLineWidth', 'widthMaxValue', 'missingLineWidth'))
        and spec.get('widthBy') != 'value'
    ):
        invalid('widthBy')
    if effect == 'heatmap' and spec.get('heatRadiusStops') and 'heatRadius' in spec:
        invalid('heatRadiusStops')
    if effect == 'points':
        if 'minRadius' in spec and spec.get('sizeBy') != 'value':
            invalid('minRadius')
        if spec.get('minRadius', 0) > spec.get('pointRadius', 5):
            invalid('minRadius')
        if spec.get('blendMode') == 'additive' and (
            spec.get('pointShape', 'circle') != 'circle' or spec.get('strokeWidth') or spec.get('strokeColor')
        ):
            invalid('pointShape/strokeWidth')
    if effect in ('line', 'flight') and spec.get('minLineWidth', 0) > spec.get(
        'lineWidth', 1.5 if effect == 'flight' else 3
    ):
        invalid('minLineWidth')
    if (
        effect == 'line'
        and spec.get('gradient')
        and (spec.get('colorBy', 'constant') != 'constant' or spec.get('color'))
    ):
        invalid('gradient')
    if effect == 'flight' and 'minLineWidth' in spec and not spec.get('widthField'):
        invalid('widthField')
