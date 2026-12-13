"""Choose renderers for the map page or standalone gallery module."""

from pathlib import Path

from mapdataflow.bundle import bundle_modules


def bundle_gl_page(root: Path, configs) -> str:
    """Pick dependencies from all the tabs, not just the initially selected one."""
    additive = any(config.get('blendMode') == 'additive' for config in configs)
    modules = [
        'shared/basemap.mjs',
        'map/gl-components.mjs',
        'map/switcher.mjs',
        'map/view-model.mjs',
        'map/theme.mjs',
    ]
    renderer = ''
    if additive:
        modules.append('map/layers/additive-points.mjs')
        renderer = 'mountAdditivePoints'
    return (
        bundle_modules(root, modules)
        + f"""
const pageComponents = createGlComponents({renderer});
const createVizSwitcher = (map, data, options) =>
  createSwitcher((target, request) => instantiateViz(pageComponents, target, request), map, data, options);
"""
    )


def bundle_effects(root: Path) -> str:
    """Bundle the standalone effects with their basemap."""
    return (
        bundle_modules(root, ['shared/basemap.mjs', 'map/effects.mjs'])
        + """
export const createViz = (map, options) => instantiateViz(GL_EFFECTS, map, options);
"""
    )
