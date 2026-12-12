"""Guard resource paths, component boundaries, and clean Skill installation."""

import ast
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

from mapdataflow.bundle import bundle_modules, runtime_modules
from mapdataflow.html import inline_json, substitute


class ProjectStructureTests(unittest.TestCase):
    def test_static_assets_are_separate_from_code(self):
        assets = ROOT / 'examples/assets'
        for path in assets.rglob('*'):
            if path.is_file() and not path.name.startswith('.'):
                self.assertIn(path.suffix, {'.jpg', '.jpeg', '.png', '.svg', '.webp', '.avif', '.woff2'}, path)
        logo = assets / 'mapdataflow.png'
        self.assertTrue(logo.is_file())
        self.assertIn(logo.relative_to(ROOT).as_posix(), (ROOT / 'README.md').read_text(encoding='utf-8'))
        self.assertIn('assets/mapdataflow.png', (ROOT / 'examples/index.html').read_text(encoding='utf-8'))

    def test_html_commands_use_one_entry_point(self):
        self.assertEqual(sorted(SCRIPTS.glob('build_*_html.py')), [SCRIPTS / 'build_visual_html.py'])

    def test_commands_are_runnable_outside_the_repository(self):
        with tempfile.TemporaryDirectory() as folder:
            for command in SCRIPTS.glob('*.py'):
                with self.subTest(command=command.name):
                    result = subprocess.run(
                        [sys.executable, str(command), '--help'],
                        cwd=folder,
                        capture_output=True,
                        text=True,
                        check=True,
                    )
                    self.assertIn('usage:', result.stdout)

    def test_generators_do_not_import_entry_points_or_other_visualization_domains(self):
        commands = {path.stem for path in SCRIPTS.glob('*.py')}
        domains = {'map', 'globe', 'scene'}
        package = SCRIPTS / 'mapdataflow'
        for path in package.rglob('*.py'):
            owner = path.relative_to(package).parts[0]
            tree = ast.parse(path.read_text(encoding='utf-8'))
            imports = set()
            for node in ast.walk(tree):
                if isinstance(node, ast.ImportFrom):
                    imports.add(node.module or '')
                    if node.module == 'mapdataflow':
                        imports.update(f'mapdataflow.{item.name}' for item in node.names)
                elif isinstance(node, ast.Import):
                    imports.update(item.name for item in node.names)
            for module in imports:
                self.assertNotIn(module.split('.')[0], commands, path)
                if owner in domains and module.startswith('mapdataflow.'):
                    self.assertNotIn(module.split('.')[1], domains - {owner}, (path, module))

    def test_documented_local_files_exist(self):
        pages = [
            ROOT / 'README.md',
            ROOT / 'SKILL.md',
            ROOT / 'examples/README.md',
            ROOT / 'examples/SOURCES.md',
            *(ROOT / 'references').rglob('*.md'),
        ]
        for page in pages:
            text = page.read_text(encoding='utf-8')
            for command in re.findall(r'\bbuild_\w+_html\.py\b', text):
                self.assertEqual(command, 'build_visual_html.py', (page, command))
            for line in text.replace('\\\n', ' ').splitlines():
                if line.startswith('python3 ') and 'build_visual_html.py' in line:
                    self.assertIn('--spec ', line, (page, line))
                    self.assertIn('--out ', line, (page, line))
            for url in re.findall(r'\]\(([^)\s]+)\)', text):
                link = urlsplit(url)
                if link.scheme or link.netloc or not link.path:
                    continue
                target = (page.parent / unquote(link.path)).resolve()
                self.assertTrue(target.is_relative_to(ROOT) and target.exists(), (page, url))
            for path in re.findall(
                r'\b(scripts/[\w/.-]+\.py|src/[\w/.-]+\.mjs|templates/[\w/.-]+\.html)\b', text
            ):
                # The video guide also describes the generated project's own src/timing.mjs.
                if path != 'src/timing.mjs':
                    self.assertTrue((ROOT / path).is_file(), (page, path))

    def test_runtime_dependencies_are_ordered_once_and_confined_to_src(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            src = root / 'src'
            src.mkdir()
            (src / 'shared.mjs').write_text('export const one = 1;\n')
            for name in ('a', 'b'):
                (src / f'{name}.mjs').write_text("import {one} from './shared.mjs';\n")
            modules = runtime_modules(root, ['a.mjs', 'b.mjs'])
            self.assertEqual([p.name for p in modules], ['shared.mjs', 'a.mjs', 'b.mjs'])
            for path, expected in (('./a.mjs', 'Circular'), ('../outside.mjs', 'inside src')):
                (src / 'shared.mjs').write_text(f"import {{one}} from '{path}';\n")
                with self.assertRaisesRegex(ValueError, expected):
                    bundle_modules(root, ['a.mjs'])
            for invalid in ("export * from './a.mjs';", "import foo from 'external';", "'</script>'"):
                (src / 'shared.mjs').write_text(invalid)
                with self.assertRaises(ValueError):
                    bundle_modules(root, ['a.mjs'])

    def test_user_text_is_data_even_when_it_looks_like_a_template_marker(self):
        source = {'title': '__MODULE__</script><b>地图 & Earth</b>\u2028\u2029'}
        encoded = inline_json(source)
        self.assertEqual(json.loads(encoded), source)
        self.assertNotIn('<', encoded)
        self.assertEqual(
            substitute('__DATA__ __MODULE__', {'__DATA__': encoded, '__MODULE__': 'ok'}), encoded + ' ok'
        )
        for values in ({}, {'__DATA__': encoded, '__UNUSED__': ''}):
            with self.assertRaises(ValueError):
                substitute('__DATA__', values)
