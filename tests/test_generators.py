import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

import build_globe_html
import build_scene_video


class GlobeGeneratorTests(unittest.TestCase):
    def setUp(self):
        self.data = {'type': 'FeatureCollection', 'metadata': {'dataCrs': 'wgs84'}, 'features': []}

    def add_region(self, properties):
        self.data['features'].append({
            'type': 'Feature',
            'geometry': {'type': 'Polygon', 'coordinates': [[[0, 0], [1, 0], [1, 1], [0, 0]]]},
            'properties': properties,
        })

    def values(self, **options):
        prepared = build_globe_html.prepare(self.data, 'choropleth', **options)
        return [feature['properties']['__viz']['value'] for feature in prepared['features']]

    def test_unknown_explicit_metric_is_rejected(self):
        self.add_region({'population': 100})
        with self.assertRaisesRegex(ValueError, 'populatoin'):
            self.values(value_field='populatoin')

    def test_explicit_metric_preserves_nulls_and_sparse_fields(self):
        self.add_region({'population': 100, 'observed': None})
        self.add_region({'population': 120})
        self.assertEqual(self.values(value_field='observed'), [None, None])
        self.add_region({'observed': 32})
        self.assertEqual(self.values(value_field='observed'), [None, None, 32])

    def test_default_metric_retains_normalized_and_standard_fields(self):
        self.add_region({'__viz': {'value': None}, 'value': 7, 'population': 100})
        self.add_region({'value': 0, 'population': 120})
        self.add_region({'population': 140})
        self.assertEqual(self.values(), [None, 0, 140])


class SceneVideoGeneratorTests(unittest.TestCase):
    def test_generated_project_excludes_local_template_artifacts(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            template_files = (
                'package.json', 'remotion.config.ts', 'gitignore.txt',
                'src/index.jsx', 'src/SceneComposition.jsx',
            )
            for relative in (
                'LICENSE',
                'assets/components/scene/scene-narrative.mjs',
                'assets/shared/basemap.mjs', 'assets/shared/map-frame.mjs', 'assets/shared/crs.mjs',
                'assets/video-common/tsconfig.json', 'assets/video-common/record-render.mjs',
                *(f'assets/video/{name}' for name in template_files),
            ):
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / relative, target)

            local_files = ('node_modules/local-dep/index.js', 'out/previous.mp4', 'public/local.txt', '.env')
            for relative in local_files:
                target = root / 'assets/video' / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text('Local fixture', encoding='utf-8')

            scene = root / 'scene.json'
            scene.write_text(json.dumps({
                'schemaVersion': 1,
                'metadata': {'dataCrs': 'wgs84'},
                'duration': 1,
                'chapters': [{
                    'id': 'intro', 'start': 0, 'end': 1,
                    'camera': {'from': {'center': [0, 0]}},
                    'image': 'poster.png',
                }],
            }), encoding='utf-8')
            (root / 'poster.png').write_bytes(b'Referenced media fixture')
            output = root / 'generated'
            with patch.object(build_scene_video, 'ROOT', root):
                build_scene_video.build(scene, output)

            for relative in local_files:
                self.assertFalse((output / relative).exists(), relative)
            for relative in ('package.json', 'src/index.jsx', '.gitignore', 'video-manifest.json'):
                self.assertTrue((output / relative).is_file(), relative)
            self.assertEqual((output / 'public/media/000-poster.png').read_bytes(), b'Referenced media fixture')
            runtime = output / 'src/runtime'
            narrative = (runtime / 'components/scene/scene-narrative.mjs').read_text(encoding='utf-8')
            self.assertIn("from '../../shared/basemap.mjs';", narrative)
            self.assertIn("from '../../shared/map-frame.mjs';", narrative)
            for relative in ['tsconfig.json', 'scripts/record-render.mjs', 'src/runtime/shared/map-frame.mjs']:
                self.assertTrue((output / relative).is_file(), relative)
            self.assertTrue((runtime / 'shared/basemap.mjs').is_file())


if __name__ == '__main__':
    unittest.main()
