#!/usr/bin/env python3
"""Build an HTML map, globe or narrative from profiled data and a visual spec."""
import argparse
import json
from pathlib import Path
from html_output import check_output

from build_errors import BuildError, diagnostic, read_object
from provider_config import CATALOG, SERVICES, config_for_provider, merge_provider, resolve_map, resolve_provider
from basemap_config import read_basemap_file
from map_effects import build as build_effect

VIZ_EFFECTS = tuple(dict.fromkeys(effect for entry in CATALOG['map']['providers'].values()
                                  for effect in entry['effects']))
SPECIAL_OPTIONS = {
    'flight': set(), 'pulse': set(),
    'radar': {'radiusMeters', 'period', 'sweepAngle', 'opacity', 'color'},
    'hexagon': {'cellSize', 'aggregation', 'valueField', 'heightScale'},
}
COMMON_OPTIONS = {'effect', 'provider', 'title', 'theme', 'locale', 'detailFields', 'basemap'}


def build(data_path, spec_path, out, *, provider=None, token_env=None, config_path=None,
          basemap_path=None, overwrite=False):
    out = Path(out)
    check_output(out, data_path, spec_path, config_path, basemap_path, overwrite=overwrite)
    spec = read_object(Path(spec_path), 'Visualization spec')
    domain = spec.pop('domain', 'map')
    if spec.pop('output', 'html') != 'html':
        raise BuildError('UNSUPPORTED_OUTPUT', 'This entry generates HTML.', 'Use the video project generators for video.')
    if basemap_path is not None:
        if domain != 'map' or 'basemap' in spec:
            raise BuildError('BASEMAP_CONFIG', 'A separate basemap file requires a map without an inline basemap.',
                             'Provide the map basemap exactly once.')
        spec['basemap'] = read_basemap_file(basemap_path)
    if domain in ('globe', 'scene'):
        return render_target(domain, data_path, spec, out, provider, config_path, token_env, overwrite)
    if domain != 'map':
        raise BuildError('UNKNOWN_DOMAIN', 'Unknown component domain.', 'Choose map, globe or scene.')
    return build_map(data_path, spec, out, provider, token_env, config_path, overwrite)


def build_map(data_path, spec, out, provider, token_env, config_path, overwrite):
    effect = spec.get('effect')
    if effect not in VIZ_EFFECTS:
        raise BuildError('UNKNOWN_VISUALIZATION', 'Choose a supported visualization effect.',
                         'Use one of: ' + ', '.join(VIZ_EFFECTS))
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    selected, settings = resolve_map(spec, provider=provider, config=config, token_env=token_env)
    if effect not in SPECIAL_OPTIONS:
        return render_map(Path(data_path), spec, Path(out), selected, settings, token_env, overwrite)
    unknown = set(spec) - COMMON_OPTIONS - SPECIAL_OPTIONS[effect]
    if unknown:
        raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'The selected component does not use some spec options.',
                         'Check references/visualizations.md for the component input and options.')
    path = build_effect(data_path, out, effect=effect, title=spec.get('title', '地图可视化'),
                        theme=spec.get('theme', 'dark'), locale=spec.get('locale', 'zh-CN'),
                        detail_fields=spec.get('detailFields', ()),
                        radius_meters=spec.get('radiusMeters', 18000), scan_period=spec.get('period', 6000),
                        sweep_angle=spec.get('sweepAngle', 100), opacity=spec.get('opacity', .58), color=spec.get('color', '#38bdf8'),
                        cell_size=spec.get('cellSize', 500), aggregation=spec.get('aggregation', 'count'),
                        value_field=spec.get('valueField'), height_scale=spec.get('heightScale', 10),
                        basemap=spec.get('basemap'), overwrite=overwrite)
    return {'html': str(path.resolve()), 'provider': selected, 'effects': [effect],
            'rendererOwner': 'third-party' if effect == 'flight' else 'provider-native',
            'verification': 'pending-browser'}


def render_map(data_path, spec, output, provider, settings, token_env, overwrite):
    """Keep component IDs unchanged through validation and page generation."""
    if CATALOG['map']['providers'][provider]['renderer'] == 'native':
        from build_native_html import build as build_native
        return build_native(data_path, spec, output, provider, settings, token_env, overwrite=overwrite)
    from gl_html import build as build_gl
    return build_gl(data_path, spec, output, provider=provider,
                    token_env=token_env, browser_token=settings.get('token'), overwrite=overwrite)


def render_target(domain, data_path, spec, out, provider, config_path, token_env, overwrite):
    """Use the same request envelope without conflating globe/scene input formats."""
    effect = spec.pop('effect', None)
    requested = spec.pop('provider', None)
    if domain == 'scene' and effect == 'narrative':
        from build_scene_html import render
        from scene_plan import resolve_scene_target
        if set(spec) - {'theme'}:
            raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown scene option.', 'Set camera and media in scene.json.')
        scene, settings = resolve_scene_target(data_path, provider=merge_provider(provider, requested),
                                               token_env=token_env, config_path=config_path)
        path = render(data_path, out, scene, settings, overwrite=overwrite, **spec)
        return {'html': str(path.resolve()), 'provider': scene['provider'],
                'effects': [effect], 'verification': 'pending-browser'}
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    selected = resolve_provider(domain=domain, effect=effect, provider=provider, requested=requested,
                                config=config, token_env=token_env)
    if config_for_provider(config, selected):
        raise BuildError('UNUSED_PROVIDER_CONFIG', 'This component does not take a provider profile.',
                         'Supply only its documented options.')
    if domain == 'globe':
        import build_globe_html
        names = {'valueField': 'value_field', 'labelField': 'label_field', 'sourceUrl': 'source_url',
                 'countLabel': 'count_label', 'minValue': 'min_value', 'maxValue': 'max_value'}
        if set(spec) - {'title', 'description', 'note', 'credit', 'center', 'unit', *names}:
            raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown globe option.', 'Use globe options only.')
        options = {names.get(key, key): value for key, value in spec.items()}
        options.setdefault('title', '地球数据可视化')
        result = build_globe_html.build(data_path, out, effect=effect, provider=selected, overwrite=overwrite, **options)
    else:
        from build_itinerary_html import build as itinerary
        from build_story_html import build as story
        allowed = {'basemap', 'title'} if effect == 'itinerary' else {'basemap'}
        if set(spec) - allowed:
            raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown story option.', 'Set content in the input data.')
        builder = {'itinerary': itinerary, 'story': story}[effect]
        builder(data_path, out, provider=selected, overwrite=overwrite, **spec)
        result = {}
    return {**result, 'html': str(Path(out).resolve()), 'provider': selected,
            'effects': [effect], 'verification': 'pending-browser'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data', type=Path)
    parser.add_argument('--spec', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--provider', choices=sorted(SERVICES))
    parser.add_argument('--token-env')
    parser.add_argument('--config', type=Path)
    parser.add_argument('--basemap', type=Path, help='Map basemap JSON file instead of spec.basemap')
    parser.add_argument('--overwrite', action='store_true', help='Replace the existing output explicitly')
    args = parser.parse_args()
    try:
        result = build(args.data, args.spec, args.out, provider=args.provider,
                       token_env=args.token_env, config_path=args.config,
                       basemap_path=args.basemap, overwrite=args.overwrite)
    except (ValueError, TypeError, KeyError, OSError) as exc:
        parser.exit(2, diagnostic(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
