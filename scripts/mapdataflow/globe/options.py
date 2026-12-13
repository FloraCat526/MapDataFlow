"""Use the same style names, units and numeric bounds as the JavaScript components."""

import json
import re

from mapdataflow.globe.inputs import coordinate, scalar
from mapdataflow.paths import SRC

RULES = json.loads((SRC / 'globe/options.json').read_text(encoding='utf-8'))
PLACE_NAMES = {
    key: {name for row in entries for name in row[:2]}
    for key, entries in json.loads((SRC / 'globe/places.json').read_text(encoding='utf-8')).items()
    if key in ('cities', 'countries')
}
LAYER_KEYS = (
    'id',
    'effect',
    'source',
    'style',
    'filter',
    'valueField',
    'labelField',
    'unit',
    'minValue',
    'maxValue',
    'weight',
    'visible',
    'motion',
)


def _color(value):
    return isinstance(value, str) and re.fullmatch(r'#[A-Fa-f0-9]{6}', value)


def _accepts(rule, value):
    if rule == 'place':
        return isinstance(value, str) and (
            value == '' or any(value in names for names in PLACE_NAMES.values())
        )
    if rule in ('cities', 'countries'):
        return isinstance(value, list) and all(
            isinstance(name, str) and name in PLACE_NAMES[rule] for name in value
        )
    if rule == 'color':
        return _color(value)
    if rule == 'boolean':
        return isinstance(value, bool)
    if rule == 'palette':
        return isinstance(value, list) and 1 <= len(value) <= 16 and all(_color(v) for v in value)
    if rule[0] == 'range':
        if isinstance(value, list):
            return len(value) == 2 and all(_accepts(rule[1:], v) for v in value)
        return _accepts(rule[1:], value)
    if rule[0] == 'integer':
        return scalar(value) and int(value) == value and rule[1] <= value <= rule[2]
    if isinstance(rule[0], str):
        return value in rule
    return scalar(value) and rule[0] <= value <= rule[1]


def validate_style(effect, style):
    if not isinstance(style, dict):
        raise ValueError('Expected a globe style object')
    group = RULES['groups'].get(effect)
    if not group and effect != 'surface':
        raise ValueError('Invalid globe effect')
    groups = ['common', 'metric', group] if group else ['surface']
    if group in ('column', 'point', 'flight'):
        groups.append('glow')
    if effect in RULES['riseEffects']:
        groups.append('rise')
    if group and effect != group and effect in RULES:
        groups.append(effect)
    rules = {k: v for name in groups for k, v in RULES[name].items()}
    for key, value in style.items():
        if key not in rules or not _accepts(rules[key], value):
            raise ValueError(f'Invalid {effect} style.{key}')
    if 'color' in style and 'colors' in style:
        raise ValueError('Choose color or colors')
    if effect == 'flight':
        if 'altitude' in style and 'arcScale' in style:
            raise ValueError('Choose altitude or arcScale')
        if style.get('glow') and not style.get('endpoints', True):
            raise ValueError('Endpoint glow needs endpoints')


def validate_view(options):
    preset = options['style']
    surface = options['surface']
    if preset not in RULES['surfaces']:
        raise ValueError('Unknown globe style')
    validate_style('surface', surface)
    labels = options.get('labels', {})
    if not isinstance(labels, dict):
        raise ValueError('Expected a globe labels object')
    for key, value in labels.items():
        if key not in RULES['labels'] or not _accepts(RULES['labels'][key], value):
            raise ValueError(f'Invalid globe labels.{key}')
    if preset != 'dots' and any(k.startswith('dot') for k in surface):
        raise ValueError('Dot options require dots style')
    if preset.startswith('satellite') and {'landColor', 'oceanColor'}.intersection(surface):
        raise ValueError('Satellite imagery uses its own colors')
    if not _accepts(RULES['view']['fieldOfView'], options.get('fieldOfView', 50)):
        raise ValueError('Invalid globe fieldOfView')
    center = options['center']
    if (
        not isinstance(center, (list, tuple))
        or len(center) != 3
        or not coordinate([center[1], center[0]])
        or not scalar(center[2])
        or center[2] <= 0
    ):
        raise ValueError('center must be latitude longitude positive-altitude')
    if not all(isinstance(options[k], bool) for k in ('autoRotate', 'motion')) or not scalar(
        options['rotationSpeed']
    ):
        raise ValueError('Invalid globe motion or rotation speed')
    if not scalar(options['pixelRatio']) or not 0 < options['pixelRatio'] <= 4:
        raise ValueError('Invalid pixel ratio')


def validate_layer(layer):
    if not isinstance(layer, dict) or layer.keys() - set(LAYER_KEYS):
        raise ValueError('Unknown globe layer options')
    effect = layer.get('effect')
    group = RULES['groups'].get(effect) if isinstance(effect, str) else None
    if not group:
        raise ValueError('Invalid globe effect')
    for key in ('id', 'source', 'valueField', 'labelField'):
        if key in layer and (not isinstance(layer[key], str) or not layer[key].strip()):
            raise ValueError(f'Invalid {key}')
    if not isinstance(layer.get('unit', ''), str) or any(
        not isinstance(layer.get(k, True), bool) for k in ('motion', 'visible')
    ):
        raise ValueError('Invalid layer unit or visibility')
    style = layer.get('style', {})
    validate_style(effect, style)
    if group == 'heat':
        layer.setdefault('weight', 'value' if layer.get('valueField') else 'count')
        if layer['weight'] not in ('count', 'value'):
            raise ValueError('Invalid heat weight')
    elif 'weight' in layer:
        raise ValueError('weight is only available for heat layers')
    count = layer.get('weight') == 'count' or (
        group == 'hexagon' and style.get('aggregation', 'count') == 'count'
    )
    if 'filter' in layer:
        limits = layer['filter']
        if (
            count
            or group == 'hexagon'
            or not isinstance(limits, dict)
            or not limits
            or set(limits) - {'min', 'max'}
            or any(not scalar(v) for v in limits.values())
            or limits.get('min', -float('inf')) > limits.get('max', float('inf'))
        ):
            raise ValueError('Invalid metric filter')
    if count and layer.get('valueField'):
        raise ValueError('Count layers cannot bind a valueField')
    if group == 'heat' and ('minValue' in layer or 'maxValue' in layer):
        raise ValueError('Heat color represents relative density. Use intensity and scale.')
    for k in ('minValue', 'maxValue'):
        if k in layer and not scalar(layer[k]):
            raise ValueError('Invalid layer scale bound')
    if layer.get('minValue', -float('inf')) >= layer.get('maxValue', float('inf')):
        raise ValueError('Globe metric range must increase')
    return 'count' if count else 'value'
