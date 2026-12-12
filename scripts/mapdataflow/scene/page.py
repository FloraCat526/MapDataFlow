"""Resolve the narrative target or a MapLibre itinerary/story request."""

from mapdataflow.errors import BuildError
from mapdataflow.providers import merge_provider, resolve_keyless
from mapdataflow.scene import itinerary, narrative, story
from mapdataflow.scene.plan import resolve_scene_target


def build_from_spec(data_path, spec, out, *, provider, token_env, config_path, overwrite, media_root=None):
    effect = spec.pop('effect', None)
    requested = spec.pop('provider', None)
    if effect == 'narrative':
        if set(spec) - {'theme'}:
            raise BuildError(
                'UNSUPPORTED_VISUAL_OPTIONS', 'Unknown scene option.', 'Set camera and media in scene.json.'
            )
        if 'theme' in spec and spec['theme'] not in ('dark', 'light'):
            raise BuildError('UNSUPPORTED_VISUAL_OPTIONS', 'Invalid scene theme.', 'Choose dark or light.')
        scene, settings = resolve_scene_target(
            data_path,
            provider=merge_provider(provider, requested),
            token_env=token_env,
            config_path=config_path,
        )
        selected = scene['provider']
        narrative.render(data_path, out, scene, settings, media_root=media_root, overwrite=overwrite, **spec)
    else:
        selected = resolve_keyless(
            'scene',
            effect,
            provider=provider,
            requested=requested,
            config_path=config_path,
            token_env=token_env,
        )
        allowed = {'basemap', 'title'} if effect == 'itinerary' else {'basemap'}
        if set(spec) - allowed:
            raise BuildError(
                'UNSUPPORTED_VISUAL_OPTIONS', 'Unknown story option.', 'Set content in the input data.'
            )
        builder = {'itinerary': itinerary.build, 'story': story.build}[effect]
        builder(data_path, out, provider=selected, overwrite=overwrite, **spec)
    return {
        'html': str(out.resolve()),
        'provider': selected,
        'effects': [effect],
        'verification': 'pending-browser',
    }
