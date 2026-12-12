"""Resolve a requested service once, before loading credentials or choosing a renderer."""
import json
from pathlib import Path
import re

from build_errors import BuildError

CATALOG = json.loads((Path(__file__).resolve().parents[1] /
                      'assets/providers/capabilities.json').read_text(encoding='utf-8'))
DOMAINS = ('map', 'globe', 'scene')
MAP_PROVIDERS = tuple(CATALOG['map']['providers'])
SERVICES = {name for domain in DOMAINS for name in CATALOG[domain]['providers']}
_GL_FIELDS = {'basemap', 'style', 'interactive', 'timeout'}
_SCENE_FIELDS = {
    'maplibre': _GL_FIELDS,
    'mapbox': _GL_FIELDS | {'token'},
    'maptiler': _GL_FIELDS | {'apiKey'},
    'cesium': {'imagery', 'terrain', 'tiles3d', 'ionToken', 'timeout', 'interactive'},
    'static': {'imageUrl', 'geoBounds', 'attribution', 'baseZoom', 'projection'},
}


def _invalid(message):
    raise BuildError('INVALID_PROVIDER_CONFIG', message,
                     'Use a provider name and its browser configuration. Do not pass service secrets.')


def _config_selection(raw, explicit):
    """Accept one explicitly supplied profile or select a named entry from a profile set."""
    selected = raw.get('provider')
    candidates = SERVICES.intersection(raw)
    if selected is not None and (not isinstance(selected, str) or selected not in SERVICES):
        _invalid('Unknown provider name in configuration.')
    if explicit and selected and explicit != selected:
        raise BuildError('CONFIG_PROVIDER_CONFLICT', 'The configuration selects a different provider.',
                         'Align the request and the explicitly selected configuration.')
    if candidates:
        chosen = explicit or selected
        if not chosen and len(candidates) == 1:
            chosen = next(iter(candidates))
        if not chosen:
            raise BuildError('AMBIGUOUS_PROVIDER', 'Multiple provider profiles are available.',
                             'Choose one provider explicitly.')
        if chosen not in candidates or not isinstance(raw[chosen], dict):
            _invalid('Missing or invalid profile for the selected provider.')
        if set(raw) - SERVICES - {'provider'}:
            _invalid('Do not mix nested provider profiles with top-level settings.')
        if raw[chosen].get('provider', chosen) != chosen:
            _invalid('Selected profile declares a different provider.')
        return chosen
    return explicit or selected


def config_for_provider(raw, provider):
    """Copy only the already-resolved profile. Runtime validators may add authorized fields."""
    chosen = dict(raw.get(provider, raw))
    chosen.pop('provider', None)
    return chosen


def merge_provider(provider, requested):
    """Combine two explicit selections without choosing a default."""
    for name in (provider, requested):
        if name is not None and (not isinstance(name, str) or name not in SERVICES):
            raise BuildError('UNKNOWN_PROVIDER', 'Unknown provider.', 'Choose a provider from the capability catalog.')
    if requested and provider and requested != provider:
        raise BuildError('PROVIDER_CONFLICT', 'The command and input select different providers.',
                         'Align the provider options before generating.')
    return provider or requested


def resolve_provider(*, domain, effect, provider=None, requested=None, config=None,
                     token_env=None, output='html'):
    """CLI, request and explicitly chosen profile must agree. No implicit credential scan."""
    raw = {} if config is None else config
    if not isinstance(raw, dict):
        _invalid('Expected a configuration object.')
    chosen = _config_selection(raw, merge_provider(provider, requested))
    if domain not in DOMAINS:
        _invalid('Unknown visualization domain.')
    if token_env is not None and (not isinstance(token_env, str) or
                                  not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', token_env)):
        _invalid('Invalid browser credential environment variable name.')
    if token_env and not chosen:
        raise BuildError('PROVIDER_REQUIRED', 'A credential variable does not select a map provider.',
                         'Choose a provider in the command, spec, input or profile before using --token-env.')
    if not chosen and set(raw) - {'provider', 'timeout', 'interactive', 'basemap', 'style'}:
        _invalid('Provider-specific configuration requires an explicit provider.')
    catalog = CATALOG[domain]
    selected = chosen or catalog['default']
    entry = catalog['providers'].get(selected, {})
    if not isinstance(effect, str):
        raise BuildError('UNKNOWN_VISUALIZATION', 'Expected an effect name.', 'Use an effect from the catalog.')
    outputs = entry.get('outputsByEffect', {}).get(effect, entry.get('outputs', ()))
    if effect not in entry.get('effects', ()) or output not in outputs:
        raise BuildError('PROVIDER_COMPONENT_REQUIRED',
                         f'No matching {output} implementation for {selected} in {domain}.',
                         'Preserve the requested service. Check its available effects and output formats.')
    if domain == 'scene' and effect == 'narrative':
        # The plan generator only chooses the target. Check field names here without reading credentials.
        if set(raw.get(selected, raw)) - {'provider'} - _SCENE_FIELDS[selected]:
            _invalid('Unknown scene settings. Use token for Mapbox, apiKey for MapTiler or ionToken for Cesium.')
    if token_env and selected in ('maplibre', 'static', 'globe.gl'):
        _invalid('The selected service does not accept a credential environment variable.')
    return selected


def resolve_map(spec, *, provider=None, config=None, token_env=None):
    """Validate renderer-level features before a key can be used or embedded."""
    selected = resolve_provider(domain='map', effect=spec.get('effect'), provider=provider,
                                requested=spec.get('provider'), config=config, token_env=token_env)
    entry = CATALOG['map']['providers'][selected]
    settings = config_for_provider(config or {}, selected)
    allowed = {'maplibre': set(), 'mapbox': {'token'}}.get(selected, {'key'})
    if entry.get('requiresRegion'):
        allowed.add('region')
    if selected == 'amap':
        allowed.update({'serviceHost', 'showOversea'})
    if set(settings) - allowed:
        _invalid('Unknown map settings. Use token for Mapbox, key for other commercial maps and styles in the visual spec.')
    field = entry.get('credential')
    if field in settings:
        if token_env:
            raise BuildError('TOKEN_SOURCE_CONFLICT', 'Two credential sources were supplied.',
                             'Choose one explicitly authorized browser credential source.')
        if not isinstance(settings[field], str) or not settings[field].strip():
            _invalid('Browser credentials must be nonempty text.')
    if spec.get('effect') == 'heatmap' and spec.get('weight') not in entry['heatWeights']:
        if not spec.get('weight'):
            raise BuildError('HEAT_WEIGHT_REQUIRED', 'Choose a heat weight explicitly.', 'Use count or value.')
        raise BuildError('UNSUPPORTED_WEIGHT', 'The selected provider cannot render this heat weighting.',
                         'Keep the metric and provider. Do not replace weighted heat with record counts.')
    return selected, settings


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Print the built-in provider capability catalog.')
    parser.add_argument('--domain', choices=DOMAINS)
    args = parser.parse_args()
    print(json.dumps(CATALOG[args.domain] if args.domain else CATALOG, ensure_ascii=False, indent=2))
