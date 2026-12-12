"""Generate an interactive narrative HTML from a validated scene plan."""

import hashlib
import html
from pathlib import Path
from urllib.parse import quote

from mapdataflow.bundle import bundle_modules
from mapdataflow.html import check_output, inline_json, read_template, substitute, write_html
from mapdataflow.paths import ROOT
from mapdataflow.scene.media import local_media_file
from mapdataflow.scene.plan import resolve_scene_target


def build(
    data_path,
    out,
    *,
    provider=None,
    config_path=None,
    token_env=None,
    media_root=None,
    theme=None,
    overwrite=False,
):
    check_output(out, data_path, config_path, overwrite=overwrite)
    scene, config = resolve_scene_target(
        data_path, provider=provider, config_path=config_path, token_env=token_env
    )
    return render(data_path, out, scene, config, media_root=media_root, theme=theme, overwrite=overwrite)


def render(data_path, out, data, config, *, media_root=None, theme=None, overwrite=False, playback_url=None):
    """Render a validated scene. Only trusted site builders can supply a playback module."""
    source, target = Path(data_path), Path(out)
    check_output(target, source, overwrite=overwrite)
    theme = theme or data['theme']
    if theme not in ('dark', 'light'):
        raise ValueError('Theme must be dark or light')
    selected = data['provider']
    copies = {}
    assets_name = f'{target.stem}-assets'
    media_directory = Path(media_root or source.parent).resolve()

    def asset(value):
        path = local_media_file(media_directory, value)
        if path is None:
            return value
        check_output(target, path, overwrite=overwrite)
        content = path.read_bytes()
        name = f'{hashlib.sha256(content).hexdigest()[:12]}{path.suffix.lower()}'
        copies[name] = content
        return quote(f'{assets_name}/{name}')

    for collection in ('locations', 'chapters'):
        for item in data[collection]:
            if item.get('image'):
                item['image'] = asset(item['image'])
    for item in data['audio']:
        item['src'] = asset(item['src'])
    if selected == 'static':
        config['imageUrl'] = asset(config['imageUrl'])
    component = bundle_modules(ROOT, ('scene/narrative.mjs', 'scene/target.mjs'))
    document = read_template('scene/narrative')
    replacements = {
        '__LICENSE__': (ROOT / 'LICENSE').read_text(encoding='utf-8'),
        '__TITLE__': html.escape(data['title']),
        '__DATA__': inline_json(data),
        '__CONFIG__': inline_json(config),
        '__PLAYBACK_URL__': inline_json(playback_url),
        '__COMPONENT__': component,
        '__THEME__': theme,
        '__THEME_JSON__': inline_json(theme),
    }
    document = substitute(document, replacements)
    target.parent.mkdir(parents=True, exist_ok=True)
    if copies:
        assets = target.parent / assets_name
        if assets.is_symlink():
            raise ValueError('Scene media directory cannot be a symbolic link')
        assets.mkdir(exist_ok=True)
        for name, content in copies.items():
            destination = assets / name
            if destination.is_symlink():
                raise ValueError('Scene media copy cannot be a symbolic link')
            if destination.exists():
                if not destination.is_file() or destination.read_bytes() != content:
                    raise ValueError('Existing scene media does not match its content hash')
            else:
                with destination.open('xb') as handle:
                    handle.write(content)
    write_html(target, document, overwrite=overwrite)
    return target
