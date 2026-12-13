"""Generate a vendor SDK page without including GL styles or credentials from other services."""

import html
import os
import re
from urllib.parse import urlsplit

from mapdataflow.bundle import bundle_modules
from mapdataflow.coordinates import target_crs
from mapdataflow.errors import BuildError, read_object
from mapdataflow.html import (
    check_output,
    inline_json,
    read_template,
    substitute,
    write_html,
)
from mapdataflow.map.inputs import prepare_map
from mapdataflow.map.spec import validate_spec_keys
from mapdataflow.paths import ROOT
from mapdataflow.providers import CATALOG

MODULES = ('map/provider-component.mjs', 'providers/native-map.mjs')
PAGE_FIELDS = {
    'provider',
    'basemap',
    'title',
    'description',
    'theme',
    'locale',
    'unit',
    'effect',
    'sourceLabel',
    'detailFields',
}
COLOR_FIELDS = {'color', 'colorBy', 'colorScale', 'missingColor', 'opacity'}


def _check_spec(spec):
    validate_spec_keys(spec)
    effect = spec['effect']
    allowed = PAGE_FIELDS | ({'weight'} if effect == 'heatmap' else COLOR_FIELDS)
    if effect == 'points':
        allowed.update(('pointRadius', 'sizeBy', 'minRadius'))
    if effect == 'bubble':
        allowed.update(('maxRadius', 'sizeMode'))
    if effect == 'line':
        allowed.update(('lineWidth', 'widthBy', 'minLineWidth', 'widthMaxValue', 'missingLineWidth'))
    if set(spec) - allowed:
        raise BuildError(
            'UNSUPPORTED_VISUAL_OPTIONS',
            'An option is unavailable on this renderer.',
            'Check the native provider page options in references/providers.md.',
        )
    if spec.get('basemap', {}) not in ({}, {'type': 'vector'}):
        raise BuildError(
            'BASEMAP_CONFIG',
            'This renderer uses its own default basemap.',
            'Custom GL styles, imagery and terrain need a dedicated provider implementation.',
        )
    if spec.get('theme', 'dark') not in ('dark', 'light') or spec.get('locale', 'zh-CN') not in (
        'zh-CN',
        'en',
    ):
        raise BuildError('PRESENTATION_CONFIG', 'Invalid theme or locale.', 'Use dark/light and zh-CN/en.')
    for field, low, high in [('pointRadius', 1, 64), ('lineWidth', 0.1, 100), ('opacity', 0, 1)]:
        value = spec.get(field, low)
        if isinstance(value, bool) or not isinstance(value, (float, int)) or not low <= value <= high:
            raise BuildError('VISUAL_SIZE', f'Invalid {field}.', f'Use a number in [{low}, {high}].')


def _browser_config(settings, token_env):
    config = {name: settings[name] for name in ('key', 'serviceHost', 'showOversea') if name in settings}
    if token_env:
        key = os.environ.get(token_env)
        if not key:
            raise BuildError(
                'TOKEN_MISSING',
                'The authorized browser key variable is empty.',
                'Set the selected variable or omit it to generate a pending-key page.',
            )
        config['key'] = key
    if 'key' in config:
        key = config['key']
        if (
            not isinstance(key, str)
            or not re.fullmatch(r'[a-zA-Z0-9_.-]{1,512}', key)
            or key.startswith('sk.')
        ):
            raise BuildError('TOKEN_TYPE', 'Invalid browser key.', 'Only use authorized client-side keys.')
    if 'serviceHost' in config:
        host = config['serviceHost']
        url = urlsplit(host) if isinstance(host, str) else None
        if (
            not url
            or url.scheme != 'https'
            or not url.hostname
            or url.username is not None
            or url.query
            or url.fragment
        ):
            raise BuildError(
                'INVALID_PROVIDER_CONFIG',
                'Invalid AMap serviceHost.',
                'Use an authorized HTTPS service URL without credentials, query or fragment.',
            )
    if not isinstance(config.get('showOversea', False), bool):
        raise BuildError('INVALID_PROVIDER_CONFIG', 'Invalid showOversea.', 'Use a boolean.')
    return config


def build(data_path, spec, output, provider, settings, token_env, *, overwrite=False):
    check_output(output, data_path, overwrite=overwrite)
    _check_spec(spec)
    data = read_object(data_path, 'Data')
    clean, points, configs = prepare_map(data, spec, 'vector', native=True)
    if any(abs(point[1]) > 85.051129 for point in points):
        raise BuildError(
            'BASEMAP_PROJECTION',
            'Coordinates exceed this map projection.',
            'Check the geographic extent or choose an appropriate globe view.',
        )
    entry = CATALOG['map']['providers'][provider]
    region = settings.get('region')
    crs = target_crs(provider, region)
    config = _browser_config(settings, token_env)
    missing = []
    if 'key' not in config:
        missing.append('key')
    if crs is None:
        missing.append('region')
    state = 'pending-key' if 'key' in missing else 'pending-configuration' if missing else 'pending-browser'
    payload = {
        'provider': provider,
        'config': config,
        'missing': missing,
        'region': region,
        'label': entry['label'],
        'spec': configs[0],
        'theme': spec.get('theme', 'dark'),
        'data': {'type': 'FeatureCollection', 'metadata': {'dataCrs': 'wgs84'}, 'features': clean},
    }
    parts = {
        '__TITLE__': html.escape(spec['title']),
        '__LANG__': spec.get('locale', 'zh-CN'),
        '__THEME__': payload['theme'],
        '__LICENSE__': (ROOT / 'LICENSE').read_text(encoding='utf-8'),
        '__PAYLOAD__': inline_json(payload),
        '__MODULE__': bundle_modules(ROOT, MODULES),
    }
    document = substitute(read_template('map/native'), parts)
    write_html(output, document, overwrite=overwrite)
    extension = entry.get('extensions', {}).get(spec['effect'])
    return {
        'html': str(output.resolve()),
        'features': len(clean),
        'effects': [spec['effect']],
        'provider': provider,
        'basemap': entry['label'],
        'basemapType': 'vector',
        'rendererOwner': 'provider-official-extension' if extension else 'provider-native',
        'renderer': extension or provider,
        'targetCrs': crs,
        'verification': state,
        'containsBrowserToken': 'key' in config,
        'missing': missing,
    }
