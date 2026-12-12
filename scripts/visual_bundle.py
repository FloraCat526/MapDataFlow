"""Inline the map components and their local dependencies into an HTML module."""
from pathlib import Path
import re

# Dependency order for the standalone map page. No globe or scene runtime is needed.
MAP_MODULES = (
    'shared/basemap.mjs',
    'shared/color-scale.mjs',
    'recipes/gl-layers.mjs',
    'components/map/maplibre-effects.mjs',
    'components/map/point-glow.mjs',
    'components/map/gl.mjs',
)
# Only unaliased named imports can be replaced by earlier definitions in the same scope.
LOCAL_IMPORT = re.compile(
    r"""^import\s+\{\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\}\s+from\s+['"]([^'"]+)['"];?[ \t]*\n""",
    re.MULTILINE,
)


def bundle_visualizations(root: Path) -> str:
    return bundle_modules(root, MAP_MODULES)


def bundle_modules(root: Path, modules) -> str:
    assets = Path(root) / 'assets'
    included = set()
    parts = []
    for relative in modules:
        path = assets / relative
        source = path.read_text(encoding='utf-8')
        for match in LOCAL_IMPORT.finditer(source):
            dependency = (path.parent / match.group(1)).resolve()
            if dependency not in included:
                raise ValueError(f'Missing earlier dependency in map bundle: {relative} → {match.group(1)}')
        source = LOCAL_IMPORT.sub('', source)
        if re.search(r'^\s*import\b', source, re.MULTILINE):
            raise ValueError(f'Unsupported import in map bundle: {relative}')
        parts.append(source)
        included.add(path.resolve())
    combined = '\n'.join(parts)
    if '</script' in combined.lower():
        raise ValueError('Visualization code cannot be embedded safely in an inline module.')
    return combined
