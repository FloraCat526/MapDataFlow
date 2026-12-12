"""Offline provider-selection checks for the globe and narrative generators."""
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

import build_globe_html
import build_itinerary_html
import build_scene_html
import build_scene_video
import build_story_html
import create_remotion_project
import prepare_scene
from build_errors import BuildError
from scene_plan import resolve_scene_target


class ProviderTargetTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.spec = {
            'schemaVersion': 1,
            'metadata': {'dataCrs': 'wgs84'},
            'duration': 1,
            'chapters': [{'id': 'one', 'start': 0, 'end': 1, 'camera': {'from': {'center': [0, 0]}}}],
        }
        self.scene = self.write('scene.json', self.spec)

    def write(self, name, value):
        path = self.root / name
        path.write_text(json.dumps(value), encoding='utf-8')
        return path

    def test_conversion_allows_provider_selection_at_build_time(self):
        source = {'metadata': {'dataCrs': 'wgs84'}, 'events': [{'id': 'one', 'coordinates': [10, 20]}]}
        plan = self.write('plan.json', prepare_scene.prepare(source))
        self.assertEqual(resolve_scene_target(plan)[0]['provider'], 'maplibre')
        config = self.write('settings.json', {'mapbox': {'token': 'pk.synthetic'}})
        self.assertEqual(resolve_scene_target(plan, config_path=config)[0]['provider'], 'mapbox')

    def test_conversion_preserves_provider_and_omits_credentials(self):
        source = {'metadata': {'dataCrs': 'wgs84'}, 'days': [{'stops': [{'coordinates': [0, 0]}]}]}
        scene = prepare_scene.prepare({**source, 'provider': 'static'})
        self.assertEqual(scene['provider'], 'static')
        self.assertEqual(scene['chapters'][0]['camera']['from']['pitch'], 0)
        scene = prepare_scene.prepare(source, config={'cesium': {'ionToken': 'fixture-only'}})
        self.assertEqual(scene['provider'], 'cesium')
        self.assertNotIn('fixture-only', json.dumps(scene))
        with self.assertRaises(BuildError):
            prepare_scene.prepare({**source, 'provider': 'mapbox'}, provider='maplibre')

    def test_config_selects_the_same_provider_for_html_and_video(self):
        config = self.write('settings.json', {'provider': 'mapbox', 'mapboxToken': 'pk.synthetic'})
        page = build_scene_html.build(self.scene, self.root / 'scene.html', config_path=config)
        document = page.read_text(encoding='utf-8')
        data = json.loads(re.search(r'<script id="scene-data"[^>]*>(.*?)</script>', document).group(1))
        self.assertEqual(data['provider'], 'mapbox')
        project = self.root / 'project'
        manifest = build_scene_video.build(self.scene, project, config_path=config)
        self.assertEqual(manifest['provider'], data['provider'])
        runtime = json.loads((project / 'src/runtime-config.json').read_text(encoding='utf-8'))
        self.assertEqual(runtime, {'token': 'pk.synthetic'})

    def test_profile_resolution_only_embeds_the_selected_settings(self):
        config = self.write('profiles.json', {
            'mapbox': {'token': 'pk.synthetic'}, 'maptiler': {'apiKey': 'other-profile'},
        })
        scene, settings = resolve_scene_target(self.scene, provider='mapbox', config_path=config)
        self.assertEqual(scene['provider'], 'mapbox')
        self.assertEqual(settings, {'token': 'pk.synthetic'})
        with self.assertRaises(BuildError) as caught:
            resolve_scene_target(self.scene, provider='mapbox', config_path=config, token_env='TOKEN')
        self.assertEqual(caught.exception.code, 'TOKEN_SOURCE_CONFLICT')

    def test_missing_key_or_unsupported_config_never_results_in_a_default_map(self):
        for provider, code in [('mapbox', 'TOKEN_MISSING'), ('amap', 'PROVIDER_COMPONENT_REQUIRED')]:
            config = self.write('settings.json', {'provider': provider})
            for build in (build_scene_html.build, build_scene_video.build):
                target = self.root / 'result'
                with self.subTest(provider=provider, builder=build.__module__):
                    with self.assertRaises(BuildError) as caught:
                        build(self.scene, target, config_path=config)
                    self.assertEqual(caught.exception.code, code)
                    self.assertFalse(target.exists())

    def test_conflicting_request_and_scene_provider_are_rejected(self):
        scene = self.write('specific.json', {**self.spec, 'provider': 'mapbox'})
        with self.assertRaises(BuildError) as caught:
            resolve_scene_target(scene, provider='maplibre')
        self.assertEqual(caught.exception.code, 'PROVIDER_CONFLICT')

    def test_single_target_generators_reject_incompatible_provider(self):
        for name, build, args in (
            ('travel-itinerary.json', build_itinerary_html.build, {}),
            ('story-timeline.json', build_story_html.build, {}),
            ('flights.json', build_globe_html.build, {'effect': 'flight', 'title': 'Routes'}),
            ('globe-quakes.geojson', create_remotion_project.build, {}),
        ):
            data = json.loads((ROOT / 'examples/data' / name).read_text(encoding='utf-8'))
            for embedded in (False, True):
                request = {} if embedded else {'provider': 'google'}
                source = self.write(name, {**data, 'provider': 'google'} if embedded else data)
                with self.subTest(builder=build.__module__, embedded=embedded):
                    with self.assertRaises(BuildError) as caught:
                        build(source, self.root / 'output', **request, **args)
                    self.assertEqual(caught.exception.code, 'PROVIDER_COMPONENT_REQUIRED')

    def test_globe_feature_collections_require_resolved_crs(self):
        for metadata in ({}, {'dataCrs': 'wgs84', 'status': 'needs_crs'}):
            with self.assertRaises(BuildError) as caught:
                build_globe_html.prepare({'type': 'FeatureCollection', 'metadata': metadata, 'features': []}, 'spikes')
            self.assertEqual(caught.exception.code, 'CRS_UNRESOLVED')
