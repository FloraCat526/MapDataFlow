"""Inline the visualization components and their local dependencies into an HTML module."""
from pathlib import Path
import re

GL_MODULES = ('shared/crs.mjs', 'shared/color-scale.mjs', 'recipes/gl-layers.mjs', 'components/map/gl.mjs')
EFFECT_MODULES = ('shared/crs.mjs', 'components/map/maplibre-effects.mjs', 'components/map/effects.mjs')
# Only unaliased named imports can be replaced by earlier definitions in the same scope.
LOCAL_IMPORT = re.compile(
    r"""^import\s+\{\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\}\s+from\s+['"]([^'"]+)['"];?[ \t]*\n""",
    re.MULTILINE,
)


def bundle_gl_page(root: Path, configs) -> str:
    """Pick dependencies from all the tabs, not just the initially selected one."""
    additive = any(config.get('blendMode') == 'additive' for config in configs)
    modules = ['shared/basemap.mjs', 'components/map/base.mjs', *GL_MODULES, 'components/map/switcher.mjs']
    renderer = ''
    if additive:
        modules.append('components/map/point-glow.mjs')
        renderer = 'mountAdditivePoints'
    return bundle_modules(root, modules) + f"""
const pageComponents = glComponents({renderer});
const createVizSwitcher = (map, data, options) =>
  mapSwitcher((target, request) => instantiateViz(pageComponents, target, request), map, data, options);
"""


def bundle_effects(root: Path, *, standalone=True) -> str:
    """The gallery provides its own basemap. Standalone effects own their basemap."""
    modules = ['components/map/base.mjs', *EFFECT_MODULES]
    if standalone:
        modules.insert(0, 'shared/basemap.mjs')
    return bundle_modules(root, modules) + """
export const createViz = (map, options) => instantiateViz(EFFECT_COMPONENTS, map, options);
"""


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
