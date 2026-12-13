"""Standalone GL effects with checked inputs and an explicit provider."""

import html
import json
from pathlib import Path

from mapdataflow.basemap import normalize_basemap
from mapdataflow.errors import BuildError
from mapdataflow.html import (
    check_output,
    inline_json,
    read_template,
    substitute,
    write_html,
)
from mapdataflow.map.bundle import bundle_effects
from mapdataflow.map.effect_inputs import prepare
from mapdataflow.map.effect_locale import translate
from mapdataflow.map.gl import RUNTIMES, gl_token
from mapdataflow.map.inputs import EFFECTS
from mapdataflow.map.options import OPTIONS, check_options
from mapdataflow.paths import ROOT

EFFECT_OPTIONS = {effect: set(keys) for effect, keys in OPTIONS.items() if effect not in EFFECTS}
COMMON_OPTIONS = {
    'effect',
    'provider',
    'title',
    'theme',
    'locale',
    'detailFields',
    'basemap',
    'description',
    'unit',
    'sourceLabel',
}


def build_from_spec(data_path, spec, out, *, provider, token_env, browser_token, overwrite):
    check_output(out, data_path, overwrite=overwrite)
    effect = spec['effect']
    if set(spec) - COMMON_OPTIONS - EFFECT_OPTIONS[effect]:
        raise BuildError(
            'UNSUPPORTED_VISUAL_OPTIONS',
            'Unexpected options for this effect.',
            'Use the fields in references/map-components.md.',
        )
    locale = spec.get('locale', 'zh-CN')
    raw = spec.get('basemap')
    name = raw.get('style') if isinstance(raw, dict) else None
    theme = spec.get('theme', 'light' if name in ('light', 'minimal') else 'dark')
    if locale not in ('zh-CN', 'en') or theme not in ('light', 'dark'):
        raise ValueError('Unsupported locale or theme')
    if any(
        not isinstance(spec[k], str) for k in ('title', 'description', 'unit', 'sourceLabel') if k in spec
    ):
        raise ValueError('Title, description, unit and source must be text')
    basemap = normalize_basemap(raw, provider=provider, theme=theme)
    if effect == 'heat-surface' and basemap['type'] == 'terrain':
        raise ValueError('Use a flat Mercator basemap with a heat surface')
    options = {key: spec[key] for key in sorted(EFFECT_OPTIONS[effect]) if key in spec}
    check_options(effect, options)
    aggregation = options.get('aggregation', 'count')
    value = options.get('valueField')
    if effect in ('grid', 'hexagon') and aggregation != 'count' and not value:
        raise ValueError('Metric aggregation requires valueField')
    token = gl_token(provider, basemap, token_env, browser_token)
    data = json.loads(Path(data_path).read_text(encoding='utf-8'))
    data, bounds = prepare(
        data,
        effect,
        aggregation,
        value,
        spec.get('detailFields', []),
        options.get('radiusMeters', 18000),
        options=options,
    )
    title = spec.get('title', 'Map' if locale == 'en' else '地图可视化')
    settings = {
        'provider': provider,
        'token': token,
        'basemap': basemap,
        'bounds': bounds,
        'theme': theme,
        'effect': effect,
        'locale': locale,
        'data': data,
        'spec': options,
        'unit': spec.get('unit', ''),
        'description': spec.get('description', ''),
        'sourceLabel': spec.get('sourceLabel', ''),
    }
    runtime = RUNTIMES[provider]
    document = substitute(
        translate(read_template('map/effects'), locale),
        {
            '__LICENSE__': (ROOT / 'LICENSE').read_text(encoding='utf-8'),
            '__TITLE__': html.escape(title),
            '__THEME__': theme,
            '__CONFIG__': inline_json(settings),
            '__MODULE__': bundle_effects(ROOT),
            '__CSS_URL__': runtime['css'],
            '__SDK_URL__': runtime['js'],
            '__DECK__': '<script src="https://unpkg.com/deck.gl@9.1.14/dist.min.js"></script>'
            if effect == 'flight'
            else '',
        },
    )
    write_html(out, document, overwrite=overwrite)
    return {
        'html': str(out.resolve()),
        'provider': provider,
        'effects': [effect],
        'rendererOwner': {'flight': 'third-party', 'heat-surface': 'custom'}.get(effect, 'provider-native'),
        'verification': 'pending-key' if runtime['requiresKey'] and not token else 'pending-browser',
        'containsBrowserToken': bool(token),
        'basemapType': basemap['type'],
        'theme': theme,
        'features': len(data if effect == 'flight' else data['features']),
    }
