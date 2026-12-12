"""Media handling and output protection for HTML scenes and video projects."""

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

import mapdataflow.builder as builder
import mapdataflow.video.scene as scene_video
from mapdataflow.errors import BuildError


class SceneRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.request = self.root / 'request.json'
        self.request.write_text('{"domain":"scene","effect":"narrative"}')
        self.scene = self.root / 'scene.json'
        self.scene.write_text(
            json.dumps(
                {
                    'schemaVersion': 1,
                    'metadata': {'dataCrs': 'wgs84'},
                    'duration': 1,
                    'chapters': [{'id': 'one', 'start': 0, 'end': 1, 'camera': {'from': {'center': [0, 0]}}}],
                }
            )
        )
        self.image = self.root / 'thumb.png'
        self.image.write_bytes(b'local media')
        self.config = self.root / 'config.json'
        self.config.write_text(
            json.dumps(
                {
                    'provider': 'static',
                    'imageUrl': self.image.name,
                    'geoBounds': [-1, -1, 1, 1],
                }
            )
        )

    def build_html(self, scene, out, **kwargs):
        return builder.build(scene, self.request, out, **kwargs)

    def test_overwrite_never_replaces_scene_inputs(self):
        for out in (self.scene, self.request, self.config, self.image):
            original = out.read_bytes()
            with self.subTest(out=out.name):
                with self.assertRaises(BuildError) as error:
                    self.build_html(self.scene, out, config_path=self.config, overwrite=True)
                self.assertEqual(error.exception.code, 'OUTPUT_CONFLICT')
                self.assertEqual(out.read_bytes(), original)

    def test_media_directory_is_only_authorized_by_the_caller(self):
        root = self.root / '本地 素材'
        root.mkdir()
        self.image.rename(root / self.image.name)
        (root / 'unused.png').write_bytes(b'unused')
        out = self.root / 'scene.html'
        with self.assertRaises(BuildError):
            self.build_html(self.scene, out, config_path=self.config)
        self.request.write_text(json.dumps({'domain': 'scene', 'effect': 'narrative', 'mediaRoot': str(root)}))
        with self.assertRaises(BuildError) as error:
            self.build_html(self.scene, out, config_path=self.config)
        self.assertEqual(error.exception.code, 'UNSUPPORTED_VISUAL_OPTIONS')
        self.request.write_text('{"domain":"scene","effect":"narrative","theme":"light"}')
        with self.assertRaises(BuildError) as error:
            self.build_html(self.scene, out, config_path=self.config, media_root=root / 'missing')
        self.assertEqual(error.exception.code, 'MEDIA_ROOT')
        self.assertFalse(out.exists())
        self.build_html(self.scene, out, config_path=self.config, media_root=root)
        copied = list((self.root / 'scene-assets').iterdir())
        self.assertEqual([path.read_bytes() for path in copied], [b'local media'])
        self.assertNotIn(str(root), out.read_text())

    def test_media_directory_is_url_encoded_and_does_not_clobber_an_existing_asset(self):
        out = self.root / 'My #1.html'
        self.build_html(self.scene, out, config_path=self.config)
        config = json.loads(re.search(r'id="scene-config"[^>]*>(.*?)</script>', out.read_text()).group(1))
        url = config['imageUrl']
        self.assertTrue(url.startswith('My%20%231-assets/'))
        copied = self.root / unquote(url)
        self.assertEqual(copied.read_bytes(), self.image.read_bytes())
        self.build_html(self.scene, out, config_path=self.config, overwrite=True)
        copied.write_bytes(b'other file')
        with self.assertRaisesRegex(ValueError, 'content hash'):
            self.build_html(self.scene, out, config_path=self.config, overwrite=True)
        self.assertEqual(copied.read_bytes(), b'other file')

    def test_media_symlinks_are_rejected_for_both_outputs(self):
        self.image.rename(self.root / 'original.png')
        self.image.symlink_to('original.png')
        for build in (self.build_html, scene_video.build):
            out = self.root / 'output'
            with self.assertRaisesRegex(BuildError, 'symbolic links'):
                build(self.scene, out, config_path=self.config)
            self.assertFalse(out.exists())

    def test_invalid_terrain_and_static_camera_are_reported_before_writing(self):
        static = json.loads(self.config.read_text())
        for config in (
            {'provider': 'cesium', 'terrain': None},
            {'provider': 'cesium', 'terrain': {'world': 'false'}},
            {**static, 'baseZoom': 'high'},
        ):
            self.config.write_text(json.dumps(config))
            for build in (self.build_html, scene_video.build):
                with self.subTest(config=config, builder=build.__module__):
                    with self.assertRaisesRegex(ValueError, 'terrain|baseZoom'):
                        build(self.scene, self.root / 'output', config_path=self.config)
                    self.assertFalse((self.root / 'output').exists())
