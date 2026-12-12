"""Create a standalone Remotion project from an uploaded, validated scene plan."""

import json
import os
import shutil
import tempfile
from pathlib import Path

from mapdataflow.errors import BuildError
from mapdataflow.paths import ROOT
from mapdataflow.scene.media import local_media_file
from mapdataflow.scene.plan import resolve_scene_target
from mapdataflow.video.project import copy_video_project


def copy_media(scene, config, source_root, public):
    """Copy only explicitly referenced local media within the supplied folder."""
    source_root = Path(source_root).resolve()
    copied = {}

    def asset(value):
        source = local_media_file(source_root, value)
        if source is None:
            return value
        if source not in copied:
            name = f'media/{len(copied):03d}-{source.name}'
            target = public / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            copied[source] = name
        return copied[source]

    for location in scene.get('locations', []):
        if location.get('image'):
            location['image'] = asset(location['image'])
    for chapter in scene['chapters']:
        if chapter.get('image'):
            chapter['image'] = asset(chapter['image'])
    for track in scene.get('audio', []):
        track['src'] = asset(track['src'])
    if scene['provider'] == 'static':
        config['imageUrl'] = asset(config['imageUrl'])
    return len(copied)


def build(data_path, out_dir, *, provider=None, config_path=None, token_env=None, media_root=None):
    data_path, out_dir = Path(data_path), Path(out_dir)
    scene, config = resolve_scene_target(
        data_path, provider=provider, config_path=config_path, token_env=token_env, output='video'
    )
    if scene['width'] % 2 or scene['height'] % 2:
        raise BuildError(
            'VIDEO_DIMENSIONS',
            'H.264 video width and height must both be even.',
            'Choose dimensions such as 1920 × 1080 or 1280 × 720.',
        )
    if out_dir.exists():
        raise BuildError(
            'OUTPUT_EXISTS',
            'Video project output already exists.',
            'Choose a new directory to preserve existing work.',
        )
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.mapdataflow-scene-video-', dir=out_dir.parent) as temporary:
        stage = Path(temporary) / 'project'
        copy_video_project(ROOT, stage, 'scene')
        public = stage / 'public'
        count = copy_media(scene, config, media_root or data_path.parent, public)
        (stage / 'src/scene.json').write_text(
            json.dumps(scene, ensure_ascii=False, allow_nan=False), encoding='utf-8'
        )
        (stage / 'src/runtime-config.json').write_text(
            json.dumps(config, ensure_ascii=False, allow_nan=False), encoding='utf-8'
        )
        # Browser public tokens are needed locally, but the generated project is
        # not a distributable key-bearing artifact.
        if config:
            os.chmod(stage / 'src/runtime-config.json', 0o600)
        manifest = {
            'schemaVersion': 1,
            'engine': 'remotion',
            'template': 'scene',
            'provider': scene['provider'],
            'duration': scene['duration'],
            'fps': scene['fps'],
            'width': scene['width'],
            'height': scene['height'],
            'localMedia': count,
            'video': 'out/story.mp4',
            'verification': 'pending-render',
        }
        (stage / 'video-manifest.json').write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8'
        )
        stage.rename(out_dir)
    return {
        'project': str(out_dir.resolve()),
        **manifest,
        'commands': ['npm install', 'npm run browser', 'npm run studio', 'npm run still', 'npm run render'],
    }
