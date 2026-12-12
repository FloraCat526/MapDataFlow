#!/usr/bin/env python3
"""Package profiled WGS84 data and an agent-authored visual spec into local HTML."""
import argparse
import html
import json
import os
import re
from pathlib import Path
from visual_bundle import bundle_visualizations
from profile_geo import spatial_summary
from map_input import prepare_map, EFFECTS
from build_errors import BuildError, read_object, diagnostic
from visual_spec import validate_spec_keys
from ui_locale import localize_template
from html_template import TEMPLATE
from basemap_config import normalize_basemap

SDK_VERSION = '3.28.1'
MAPLIBRE_VERSION = '5.24.0'
RUNTIMES = {
    'mapbox': {'provider':'mapbox', 'label':'Mapbox', 'version':SDK_VERSION,
               'js':f'https://api.mapbox.com/mapbox-gl-js/v{SDK_VERSION}/mapbox-gl.js',
               'css':f'https://api.mapbox.com/mapbox-gl-js/v{SDK_VERSION}/mapbox-gl.css',
               'global':'mapboxgl', 'style':'mapbox://styles/mapbox/dark-v11', 'requiresKey':True,
               'basemap':'Mapbox', 'styles':{'dark':'mapbox://styles/mapbox/dark-v11','light':'mapbox://styles/mapbox/light-v11'}},
    'maplibre': {'provider':'maplibre', 'label':'MapLibre + OpenFreeMap', 'version':MAPLIBRE_VERSION,
                 'js':f'https://unpkg.com/maplibre-gl@{MAPLIBRE_VERSION}/dist/maplibre-gl.js',
                 'css':f'https://unpkg.com/maplibre-gl@{MAPLIBRE_VERSION}/dist/maplibre-gl.css',
                 'global':'maplibregl', 'style':'https://tiles.openfreemap.org/styles/dark',
                 'requiresKey':False, 'basemap':'OpenFreeMap', 'styles':{'dark':'https://tiles.openfreemap.org/styles/dark','light':'https://tiles.openfreemap.org/styles/positron'}}
}


def inline_json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False).replace('<', r'\u003c').replace('\u2028', r'\u2028').replace('\u2029', r'\u2029')


def build(data_path, spec_path, output, token_env=None, *, provider='mapbox', browser_token=None, visual_spec=None):
    if provider not in RUNTIMES:
        raise ValueError('This HTML packager supports Mapbox and MapLibre only; retain the requested provider and use its capability reference to generate native code.')
    runtime = dict(RUNTIMES[provider])
    if output.exists():
        raise BuildError('OUTPUT_EXISTS', 'Output already exists; choose a new path to preserve existing work.', 'Choose a new output filename.')
    data = read_object(data_path, 'Data')
    spec = read_object(spec_path, 'Spec') if visual_spec is None else visual_spec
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
    basemap = normalize_basemap(spec.get('basemap'), provider=provider, theme=theme)
    runtime['styles'] = {t: normalize_basemap(spec.get('basemap'), provider=provider, theme=t)['styleUrl'] for t in ('dark','light')}
    runtime['style'] = basemap['styleUrl']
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
    module = bundle_visualizations(assets.parent)
    module += '\n' + (shared/'view-model.mjs').read_text(encoding='utf-8')
    module += '\n' + (shared/'gl-theme.mjs').read_text(encoding='utf-8')
    if '</script' in module.lower():
        raise ValueError('Recipe cannot be safely embedded as an inline module.')
    substitutions = {'THEME':theme, 'LAYOUT':layout, 'TITLE': html.escape(base['title']), 'SDK_VERSION': SDK_VERSION, 'MODULE': module, 'PAYLOAD': inline_json(payload)}
    document = re.sub(r'__(TITLE|SDK_VERSION|MODULE|PAYLOAD|THEME|LAYOUT)__', lambda match: substitutions[match.group(1)], localize_template(TEMPLATE, locale))
    license_text = (Path(__file__).resolve().parents[1] / 'LICENSE').read_text(encoding='utf-8')
    notice = '<!--\nMapDataFlow template and bundled code\n' + license_text + '\nThird-party SDKs, basemaps and input data retain their own terms.\n-->\n'
    document = document.replace('<!doctype html>', '<!doctype html>\n' + notice, 1)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf-8') as target:
        target.write(document)
    return {'html':str(output.resolve()), 'features':len(clean), 'effects':[c['effect'] for c in configs],
            'provider':provider, 'rendererOwner':'hybrid' if runtime.get('supplements') else 'provider-native',
            'supplements':runtime.get('supplements', []),
            'basemap':runtime['basemap'], 'basemapType':basemap['type'], 'sdkVersion':runtime['version'],
            'verification':'pending-browser' if token or not runtime['requiresKey'] else 'pending-key',
            'containsBrowserToken':bool(token), 'theme':theme, 'themeSwitcher':spec.get('themeSwitcher',True)}




def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('data',type=Path);p.add_argument('--spec',required=True,type=Path)
    p.add_argument('--out',required=True,type=Path)
    p.add_argument('--token-env',help='Explicitly authorized environment variable containing a public browser Token')
    args=p.parse_args()
    try:
        result=build(args.data,args.spec,args.out,token_env=args.token_env)
    except (ValueError,OSError,KeyError,TypeError) as exc:
        p.exit(2, diagnostic(exc))
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    main()
