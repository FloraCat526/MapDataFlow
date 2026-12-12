"""Package the scene-narrative implementation for generated artifacts."""

import shutil


NARRATIVE_MODULE = 'components/scene/scene-narrative.mjs'
BASEMAP_MODULE = 'shared/basemap.mjs'
SOURCE_IMPORT = "import {normalizeBasemap, applyBasemap} from '../../shared/basemap.mjs';\n"


def read_scene_narrative(assets_dir, basemap_import):
    source = (assets_dir / NARRATIVE_MODULE).read_text(encoding='utf-8')
    if source.count(SOURCE_IMPORT) != 1:
        raise ValueError('Scene basemap import changed; update the standalone scene bundler')
    return source.replace(SOURCE_IMPORT, basemap_import, 1)


def copy_scene_runtime(assets_dir, runtime_dir):
    """Keep the relative module paths expected by stand-alone video templates."""
    narrative = runtime_dir / 'components/scene-narrative.mjs'
    basemap = runtime_dir / BASEMAP_MODULE
    narrative.parent.mkdir(parents=True, exist_ok=True)
    basemap.parent.mkdir(parents=True, exist_ok=True)
    runtime_import = "import {normalizeBasemap, applyBasemap} from '../shared/basemap.mjs';\n"
    narrative.write_text(read_scene_narrative(assets_dir, runtime_import), encoding='utf-8')
    shutil.copyfile(assets_dir / BASEMAP_MODULE, basemap)
