"""Build a clean, self-contained Remotion project and optionally render it."""

import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from string import Template

from mapdataflow.bundle import runtime_modules
from mapdataflow.errors import BuildError


@dataclass(frozen=True)
class VideoTemplate:
    composition: str
    runtime: tuple[str, ...]
    sources: tuple[str, ...] = ()


# Deliberately copy only project sources, never local installs, builds, or credentials.
VIDEO_TEMPLATES = {
    'scene': VideoTemplate('SceneComposition', ('scene/narrative.mjs', 'scene/target.mjs')),
    'geojson': VideoTemplate('GeoJSONComposition', ('shared/map-frame.mjs',), ('MapStage.jsx', 'timing.mjs')),
}


def copy_video_project(root: Path, stage: Path, template: str):
    project = VIDEO_TEMPLATES[template]
    templates = root / 'templates/video'
    source = templates / template
    shared = templates / 'shared'

    def copy(path, relative):
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)

    copy(source / 'remotion.config.ts', 'remotion.config.ts')
    package = Template((shared / 'package.template.json').read_text(encoding='utf-8'))
    (stage / 'package.json').write_text(
        package.substitute(template=template, composition=project.composition), encoding='utf-8'
    )
    for name in ('index.jsx', f'{project.composition}.jsx', *project.sources):
        copy(source / 'src' / name, Path('src') / name)
    copy(source / 'gitignore.txt', '.gitignore')
    copy(shared / 'tsconfig.json', 'tsconfig.json')
    copy(shared / 'record-render.mjs', 'scripts/record-render.mjs')
    copy(root / 'LICENSE', 'LICENSE')
    (stage / 'public').mkdir()
    # Use the resolved source so JSON imports travel with their module, as in standalone HTML.
    for module, code in runtime_modules(root, project.runtime).items():
        target = stage / 'src/runtime' / module
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(code, encoding='utf-8')


def run_project(out_dir, *, install=False, render=False, browser_executable=None):
    out_dir = Path(out_dir).resolve()
    npm = shutil.which('npm')
    if not npm:
        raise BuildError(
            'NODE_REQUIRED',
            'npm is unavailable for optional video rendering.',
            'Install Node.js 20+; the generated project remains available.',
        )
    if install:
        subprocess.run([npm, 'install', '--no-audit', '--no-fund'], cwd=out_dir, check=True)
    if render:
        if not (out_dir / 'node_modules/.bin/remotion').is_file():
            raise BuildError(
                'VIDEO_DEPENDENCIES',
                'The video project dependencies are not installed.',
                'Run npm install in the generated project, or use --install --render.',
            )
        args = [npm, 'run', 'render']
        if browser_executable:
            args.extend(['--', f'--browser-executable={Path(browser_executable).resolve()}'])
        subprocess.run(args, cwd=out_dir, check=True)
        output = out_dir / 'out/story.mp4'
        if not output.is_file() or output.stat().st_size == 0:
            raise BuildError(
                'VIDEO_OUTPUT',
                'The renderer did not produce an MP4.',
                'Inspect the render diagnostics in the generated project.',
            )
        # npm postrender records the output. Run the same recorder if hooks were disabled.
        manifest = json.loads((out_dir / 'video-manifest.json').read_text(encoding='utf-8'))
        if (
            manifest.get('verification') != 'rendered-awaiting-visual-review'
            or manifest.get('bytes') != output.stat().st_size
        ):
            subprocess.run(['node', 'scripts/record-render.mjs'], cwd=out_dir, check=True)
        return str(output)
