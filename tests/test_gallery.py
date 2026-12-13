"""Check the three gallery builds against the public navigation and tracked pages."""

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from filecmp import cmp
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class GalleryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.groups = {}
        self.domain = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get('class', '').split()
        if tag == 'div' and 'case-items' in classes:
            self.domain = attrs['id'].removesuffix('-cases')
            self.groups[self.domain] = []
        if tag == 'a' and 'case' in classes:
            self.groups[self.domain].append(attrs['href'])


class GalleryTests(unittest.TestCase):
    def test_manifest_describes_every_distributed_dataset(self):
        gallery = ROOT / 'examples'
        records = json.loads((gallery / 'manifest.json').read_text(encoding='utf-8'))['data']
        paths = [gallery / record['file'] for record in records]
        self.assertCountEqual(
            paths, [p for p in (gallery / 'data').iterdir() if p.is_file() and not p.name.startswith('.')]
        )
        for path, record in zip(paths, records):
            with self.subTest(file=path.name):
                data = path.read_bytes()
                self.assertEqual(len(data), record['bytes'])
                self.assertEqual(hashlib.sha256(data).hexdigest(), record['sha256'])

    def test_each_domain_rebuilds_only_its_linked_pages(self):
        links = GalleryLinks()
        gallery = ROOT / 'examples'
        links.feed((gallery / 'index.html').read_text(encoding='utf-8'))
        self.assertEqual(set(links.groups), {'map', 'globe', 'scene'})
        self.assertCountEqual(
            (path.relative_to(gallery).as_posix() for path in (gallery / 'maps').glob('*.html')),
            (page for pages in links.groups.values() for page in pages),
        )
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            output = root / 'examples'
            shutil.copyfile(ROOT / 'LICENSE', root / 'LICENSE')
            for name in ('scripts', 'src', 'templates', 'examples'):
                shutil.copytree(
                    ROOT / name,
                    root / name,
                    ignore=shutil.ignore_patterns('maps', 'node_modules', '__pycache__', 'map-components.js'),
                )
            scene_spec = output / 'specs/mountain-flyover.scene.json'
            scene_spec.unlink()
            for domain, pages in links.groups.items():
                with self.subTest(domain=domain):
                    subprocess.run(
                        [sys.executable, 'build.py', '--domain', domain],
                        cwd=output,
                        check=True,
                        stdout=subprocess.PIPE,
                    )
                    built = list((output / 'maps').glob('*.html'))
                    self.assertCountEqual([p.relative_to(output).as_posix() for p in built], pages)
                    if domain == 'scene':
                        self.assertEqual(
                            list(scene_spec.parent.glob('mountain-flyover.*.json')), [scene_spec]
                        )
                        self.assertTrue(cmp(scene_spec, gallery / 'specs' / scene_spec.name, shallow=False))
                    for page in built:
                        self.assertTrue(
                            cmp(page, gallery / 'maps' / page.name, shallow=False),
                            f'Rebuild {page.name} with npm run examples:build',
                        )
                        page.unlink()
            self.assertTrue(
                cmp(output / 'js/map-components.js', gallery / 'js/map-components.js', shallow=False)
            )
