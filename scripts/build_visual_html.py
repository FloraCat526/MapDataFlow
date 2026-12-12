#!/usr/bin/env python3
"""Build an HTML map, globe or narrative from profiled data and a visual spec."""
import argparse
import json
from pathlib import Path

from build_errors import BuildError, diagnostic, read_object
from build_map_html import render
from provider_config import CATALOG, SERVICES, resolve_map, resolve_provider, config_for_provider
from build_effect_html import build as build_effect

VIZ_EFFECTS = tuple(dict.fromkeys(effect for entry in CATALOG['map']['providers'].values()
                                  for effect in entry['effects']))
SPECIAL_OPTIONS = {
    'flight': set(), 'pulse': set(),
    'radar': {'radiusMeters', 'period', 'sweepAngle', 'opacity', 'color'},
    'hexagon': {'cellSize', 'aggregation', 'valueField', 'heightScale'},
}
COMMON_OPTIONS = {'effect', 'provider', 'title', 'theme', 'locale', 'detailFields', 'basemap'}


def build(data_path, spec_path, out, *, provider=None, token_env=None, config_path=None):
    spec = read_object(Path(spec_path), 'Visualization spec')
    domain = spec.pop('domain', 'map')
    if spec.pop('output', 'html') != 'html':
        raise BuildError('UNSUPPORTED_OUTPUT', 'This entry generates HTML.', 'Use the video project generators for video.')
    if domain in ('globe', 'scene'):
        return render_target(domain, data_path, spec, out, provider, config_path, token_env)
    if domain != 'map':
        raise BuildError('UNKNOWN_DOMAIN', 'Unknown component domain.', 'Choose map, globe or scene.')
    effect = spec.get('effect')
    if effect not in VIZ_EFFECTS:
        raise BuildError('UNKNOWN_VISUALIZATION', 'Choose a supported visualization effect.',
                         'Use one of: ' + ', '.join(VIZ_EFFECTS))
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    selected, settings = resolve_map(spec, provider=provider, config=config, token_env=token_env)
    if effect not in SPECIAL_OPTIONS:
        return render(data_path, spec, out, selected, settings, token_env)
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
                        basemap=spec.get('basemap'))
    return {'html': str(path.resolve()), 'provider': selected, 'effects': [effect],
            'rendererOwner': 'third-party' if effect == 'flight' else 'provider-native',
            'verification': 'pending-browser'}


def render_target(domain, data_path, spec, out, provider, config_path, token_env):
    """Use the same request envelope without conflating globe/scene input formats."""
    effect = spec.pop('effect', None)
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    requested = spec.pop('provider', None)
    if domain == 'scene':
        embedded = read_object(Path(data_path), 'Scene').get('provider')
        if embedded is not None and requested is not None and embedded != requested:
            raise BuildError('PROVIDER_CONFLICT', 'Scene and visual spec select different providers.',
                             'Keep a single provider for this scene.')
        if requested is None:
            requested = embedded
    selected = resolve_provider(domain=domain, effect=effect, provider=provider, requested=requested,
                                config=config, token_env=token_env)
    if effect != 'narrative' and config_for_provider(config, selected):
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
        result = build_globe_html.build(data_path, out, effect=effect, provider=selected, **options)
    else:
        if effect == 'narrative':
            import build_scene_html
            if set(spec) - {'theme'}:
                raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown scene option.', 'Set camera and media in scene.json.')
            build_scene_html.build(data_path, out, provider=selected, token_env=token_env,
                                   config_path=config_path, **spec)
        else:
            from build_itinerary_html import build as itinerary
            from build_story_html import build as story
            if set(spec) - {'basemap'}:
                raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Unknown story option.', 'Set content in the input data.')
            builder = {'itinerary': itinerary, 'story': story}[effect]
            builder(data_path, out, provider=selected, **spec)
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
    args = parser.parse_args()
    try:
        result = build(args.data, args.spec, args.out, provider=args.provider,
                       token_env=args.token_env, config_path=args.config)
    except (ValueError, TypeError, KeyError, OSError) as exc:
        parser.exit(2, diagnostic(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
