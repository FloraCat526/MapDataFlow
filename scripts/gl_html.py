"""Package profiled WGS84 data and an agent-authored visual spec into local HTML."""
import html
import json
import os
import re
from pathlib import Path
from visual_bundle import bundle_gl_page
from profile_geo import spatial_summary
from map_input import prepare_map
from html_output import check_output, write_html
from build_errors import BuildError, read_object
from visual_spec import validate_spec_keys
from ui_locale import localize_template
from html_template import TEMPLATE
from basemap_config import normalize_basemap

MAPBOX_VERSION = '3.28.1'
MAPLIBRE_VERSION = '5.24.0'
RUNTIMES = {
    'mapbox': {
        'provider': 'mapbox', 'label': 'Mapbox', 'version': MAPBOX_VERSION,
        'js': f'https://api.mapbox.com/mapbox-gl-js/v{MAPBOX_VERSION}/mapbox-gl.js',
        'css': f'https://api.mapbox.com/mapbox-gl-js/v{MAPBOX_VERSION}/mapbox-gl.css',
        'global': 'mapboxgl', 'requiresKey': True, 'basemap': 'Mapbox',
    },
    'maplibre': {
        'provider': 'maplibre', 'label': 'MapLibre + OpenFreeMap', 'version': MAPLIBRE_VERSION,
        'js': f'https://unpkg.com/maplibre-gl@{MAPLIBRE_VERSION}/dist/maplibre-gl.js',
        'css': f'https://unpkg.com/maplibre-gl@{MAPLIBRE_VERSION}/dist/maplibre-gl.css',
        'global': 'maplibregl', 'requiresKey': False, 'basemap': 'OpenFreeMap',
    },
}


def inline_json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False).replace('<', r'\u003c').replace('\u2028', r'\u2028').replace('\u2029', r'\u2029')


def build(data_path, spec, output, *, provider, token_env=None, browser_token=None, overwrite=False):
    check_output(output, data_path, overwrite=overwrite)
    if provider not in RUNTIMES:
        raise ValueError('This HTML packager supports Mapbox and MapLibre only; retain the requested provider and use its capability reference to generate native code.')
    runtime = dict(RUNTIMES[provider])
    data = read_object(data_path, 'Data')
    if spec.get('provider', provider) != provider:
        raise BuildError('PROVIDER_CONFLICT', 'Map packager and request select different providers.',
                         'Use build_visual_html.py for provider selection.')
    validate_spec_keys(spec)
    locale = spec.get('locale', 'zh-CN')
    if locale not in ('zh-CN', 'en'):
        raise BuildError('LOCALE_CONFIG', 'Unsupported locale.', 'Use zh-CN or en.')
    theme = spec.get('theme', 'dark')
    if theme not in ('dark', 'light') or not isinstance(spec.get('themeSwitcher', True), bool):
        raise BuildError('THEME_CONFIG', 'theme must be dark or light; themeSwitcher must be boolean.', 'Set theme to dark/light and optionally themeSwitcher to false for a fixed appearance.')
    basemaps = {name: normalize_basemap(spec.get('basemap'), provider=provider, theme=name)
                for name in ('dark', 'light')}
    basemap = basemaps[theme]
    runtime['style'] = basemap['styleUrl']
    runtime['styles'] = {name: config['styleUrl'] for name, config in basemaps.items()}
    if basemap['type'] != 'vector':
        runtime['basemap'] = 'Terrain' if basemap['type'] == 'terrain' else 'Satellite imagery'
    elif (spec.get('basemap') or {}).get('styleUrl'):
        runtime['basemap'] = 'Custom vector style'
    layout = spec.get('layout', 'explore')
    aggregation = spec.get('aggregation', 'none')
    clean, points, configs = prepare_map(data, spec, basemap['type'])
    base = configs[0]
    token = (browser_token if browser_token is not None else os.environ.get(token_env, '') if token_env else '') if runtime['requiresKey'] else ''
    if runtime['requiresKey'] and token_env and not token:
        raise BuildError('TOKEN_MISSING', 'The explicitly selected Token environment variable is empty.', 'Populate the explicitly authorized variable or use an authorized config file.')
    if token and (not isinstance(token, str) or not token.startswith('pk.')):
        raise BuildError('TOKEN_TYPE', 'Only a browser public Mapbox Token is accepted; never embed a secret token.', 'Use an authorized pk. browser token.')
    if provider == 'mapbox' and basemap['type'] != 'vector' and not token:
        raise BuildError('TOKEN_MISSING', 'Mapbox imagery and terrain require an explicitly authorized public browser Token.', 'Provide an authorized Mapbox credential source before generating this basemap.')
    if any(c.get('blendMode') == 'additive' for c in configs):
        runtime['supplements'] = ['https://unpkg.com/deck.gl@9.1.14/dist.min.js']
    payload = {'data': {'type':'FeatureCollection','metadata':{'dataCrs':'wgs84'},'features':clean},
               'ui':{'locale':locale,'showRecords':spec.get('showRecords',False),'layout':layout,'aggregation':aggregation,'dataDescription':spec.get('dataDescription',''),'subtitle':spec.get('subtitle',''),'recordLabel':spec.get('recordLabel',''),'metricLabel':spec.get('metricLabel','')},
               'appearance':{'theme':theme,'themeSwitcher':spec.get('themeSwitcher',True)}, 'basemap':basemap, 'configs':configs, 'view':spatial_summary(points), 'token':token, 'runtime':runtime}
    assets = Path(__file__).resolve().parents[1]/'assets'
    shared = assets/'shared'
    module = bundle_gl_page(assets.parent, configs)
    module += '\n' + (shared/'view-model.mjs').read_text(encoding='utf-8')
    module += '\n' + (shared/'gl-theme.mjs').read_text(encoding='utf-8')
    if '</script' in module.lower():
        raise ValueError('Recipe cannot be safely embedded as an inline module.')
    substitutions = {'THEME':theme, 'LAYOUT':layout, 'TITLE': html.escape(base['title']), 'MODULE': module, 'PAYLOAD': inline_json(payload)}
    document = re.sub(r'__(TITLE|MODULE|PAYLOAD|THEME|LAYOUT)__', lambda match: substitutions[match.group(1)], localize_template(TEMPLATE, locale))
    license_text = (Path(__file__).resolve().parents[1] / 'LICENSE').read_text(encoding='utf-8')
    notice = '<!--\nMapDataFlow template and bundled code\n' + license_text + '\nThird-party SDKs, basemaps and input data retain their own terms.\n-->\n'
    document = document.replace('<!doctype html>', '<!doctype html>\n' + notice, 1)
    write_html(output, document, overwrite=overwrite)
    return {'html':str(output.resolve()), 'features':len(clean), 'effects':[c['effect'] for c in configs],
            'provider':provider, 'rendererOwner':'hybrid' if runtime.get('supplements') else 'provider-native',
            'supplements':runtime.get('supplements', []),
            'basemap':runtime['basemap'], 'basemapType':basemap['type'], 'sdkVersion':runtime['version'],
            'verification':'pending-browser' if token or not runtime['requiresKey'] else 'pending-key',
            'containsBrowserToken':bool(token), 'theme':theme, 'themeSwitcher':spec.get('themeSwitcher',True)}
