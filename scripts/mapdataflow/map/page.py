"""Select a map renderer after validating the requested provider and effect."""

from pathlib import Path

from mapdataflow.errors import BuildError, read_object
from mapdataflow.map import effects, gl, native
from mapdataflow.providers import CATALOG, resolve_map

MAP_EFFECTS = tuple(
    dict.fromkeys(effect for entry in CATALOG['map']['providers'].values() for effect in entry['effects'])
)


def build_from_spec(data_path, spec, out, *, provider, token_env, config_path, overwrite):
    effect = spec.get('effect')
    if effect not in MAP_EFFECTS:
        raise BuildError(
            'UNKNOWN_VISUALIZATION',
            'Choose a supported visualization effect.',
            'Use one of: ' + ', '.join(MAP_EFFECTS),
        )
    config = read_object(Path(config_path), 'Authorized config') if config_path else {}
    selected, settings = resolve_map(spec, provider=provider, config=config, token_env=token_env)
    renderer = CATALOG['map']['providers'][selected]['renderer']
    if renderer == 'native':
        return native.build(data_path, spec, out, selected, settings, token_env, overwrite=overwrite)
    if effect in effects.EFFECT_OPTIONS:
        return effects.build_from_spec(
            data_path,
            spec,
            out,
            provider=selected,
            token_env=token_env,
            browser_token=settings.get('token'),
            overwrite=overwrite,
        )
    return gl.build(
        data_path,
        spec,
        out,
        provider=selected,
        token_env=token_env,
        browser_token=settings.get('token'),
        overwrite=overwrite,
    )
