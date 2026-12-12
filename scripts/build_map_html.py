#!/usr/bin/env python3
"""Generate MapLibre/OpenFreeMap by default; preserve explicit map provider selection."""
import argparse
import json
from pathlib import Path
from gl_html import build as build_gl
from build_errors import BuildError, read_object, diagnostic

from provider_config import CATALOG, MAP_PROVIDERS as PROVIDERS, resolve_map


def build(data_path, spec_path, output, provider=None, token_env=None, config_path=None):
    spec = read_object(Path(spec_path), 'Spec')
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    selected, settings = resolve_map(spec, provider=provider, config=config, token_env=token_env)
    return render(data_path, spec, output, selected, settings, token_env)


def render(data_path, spec, output, provider, settings, token_env):
    """Dispatch a resolved map request. The original class ID is kept in the result."""
    effect = spec.get('effect')
    if effect == 'category-points':
        if spec.get('colorBy', 'category') != 'category':
            raise BuildError('CATEGORY_COLOR_REQUIRED', 'Category points require categorical color.',
                             'Set colorBy to category or use point-color for numeric color.')
        spec = {**spec, 'effect': 'points', 'colorBy': 'category'}
    entry = CATALOG['map']['providers'][provider]
    if entry['renderer'] == 'native':
        from build_native_html import build as build_native
        result = build_native(Path(data_path), spec, Path(output), provider, settings, token_env)
    else:
        result = build_gl(Path(data_path), None, Path(output), token_env=token_env,
                          provider=provider, browser_token=settings.get('token'), visual_spec=spec)
    result['effects'][0] = effect
    return result


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('data',type=Path);p.add_argument('--spec',required=True,type=Path)
    p.add_argument('--out',required=True,type=Path)
    p.add_argument('--provider',choices=PROVIDERS)
    p.add_argument('--token-env',help='Environment variable holding an authorized browser key or token')
    p.add_argument('--config',type=Path,help='Explicitly authorized local JSON: {"provider":"mapbox", "mapboxToken":"..."}')
    args=p.parse_args()
    try:
        result=build(args.data,args.spec,args.out,provider=args.provider,token_env=args.token_env,config_path=args.config)
    except (ValueError,OSError,KeyError,TypeError) as exc:
        p.exit(2, diagnostic(exc))
    print(json.dumps(result,ensure_ascii=False))


if __name__=='__main__':
    main()
