"""Assemble HTML and video runtimes from the same tested scene modules."""
import base64
from pathlib import Path
import re
import shutil
from urllib.parse import urlparse

from build_errors import BuildError

NARRATIVE = 'components/scene/scene-narrative.mjs'
BASEMAP = 'shared/basemap.mjs'
FRAME = 'shared/map-frame.mjs'
CRS = 'shared/crs.mjs'
VIDEO_SOURCES = {
    'video': ('src/SceneComposition.jsx',),
    'remotion': ('src/Composition.jsx', 'src/MapStage.jsx', 'src/timing.mjs'),
}


def local_media_file(root, value):
    """Return a real local media source or None for a remote URL."""
    parsed = urlparse(value)
    if parsed.scheme in ('http', 'https') and parsed.netloc:
        return None
    relative = Path(value)
    if parsed.scheme or parsed.netloc or relative.is_absolute() or '..' in relative.parts:
        raise BuildError('MEDIA_URL', 'Unsupported media reference.',
                         'Use HTTPS or a relative file within the media folder.')
    path = root
    for segment in relative.parts:
        path = path / segment
        if path.is_symlink():
            raise BuildError('MEDIA_FILE', 'Scene media cannot use symbolic links.',
                             'Select the actual files with --media-root.')
    if not path.is_file() or root not in path.resolve().parents:
        raise BuildError('MEDIA_FILE', 'A referenced media file is missing or outside the media folder.',
                         'Place referenced media beside the scene, or select --media-root explicitly.')
    return path


def inline_narrative(assets):
    """Embed each dependency in its own module scope for standalone HTML."""
    source = (assets / NARRATIVE).read_text(encoding='utf-8')
    for relative in (FRAME, BASEMAP, CRS):
        dependency = (assets / relative).read_bytes()
        specifier = f"'../../{relative}'"
        if source.count(specifier) != 1 or re.search(rb'^\s*import\s', dependency, re.M):
            raise ValueError(f'Unexpected scene dependency graph for {relative}')
        uri = 'data:text/javascript;base64,' + base64.b64encode(dependency).decode('ascii')
        source = source.replace(specifier, f'"{uri}"')
    if re.search(r"^import .* from ['\"]\.", source, re.M):
        raise ValueError('Unresolved scene module in standalone HTML')
    return source


def copy_video_project(root: Path, stage: Path, template: str):
    """Copy only maintained source files. Both outputs are independent projects."""
    assets = root / 'assets'

    def copy(source, relative):
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)

    sources = VIDEO_SOURCES[template]
    for relative in ('package.json', 'remotion.config.ts', 'src/index.jsx', *sources):
        copy(assets / template / relative, relative)
    copy(assets / template / 'gitignore.txt', '.gitignore')
    copy(assets / 'video-common/tsconfig.json', 'tsconfig.json')
    copy(assets / 'video-common/record-render.mjs', 'scripts/record-render.mjs')
    copy(root / 'LICENSE', 'LICENSE')
    (stage / 'public').mkdir()
    for module in ((FRAME, BASEMAP, CRS, NARRATIVE) if template == 'video' else (FRAME,)):
        copy(assets / module, Path('src/runtime') / module)
