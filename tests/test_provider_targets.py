"""Offline provider-selection checks for the globe and narrative generators."""

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

import mapdataflow.builder as builder
import mapdataflow.globe.page as globe_page
import mapdataflow.scene.itinerary as itinerary
import mapdataflow.scene.plan as scene_plan
import mapdataflow.scene.prepare_narrative as prepare_scene
import mapdataflow.scene.story as story
import mapdataflow.video.geojson as geojson_video
import mapdataflow.video.scene as scene_video
from mapdataflow.errors import BuildError
from mapdataflow.globe.inputs import prepare as prepare_globe
from mapdataflow.providers import CATALOG, resolve_provider
from mapdataflow.scene.plan import resolve_scene_target
from mapdataflow.video.project import VIDEO_TEMPLATES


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
        self.request = self.write('visual.json', {'domain': 'scene', 'effect': 'narrative'})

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
        config = self.write('settings.json', {'provider': 'mapbox', 'token': 'pk.synthetic'})
        page = builder.build(self.scene, self.request, self.root / 'scene.html', config_path=config)
        document = Path(page['html']).read_text(encoding='utf-8')
        data = json.loads(re.search(r'<script id="scene-data"[^>]*>(.*?)</script>', document).group(1))
        self.assertEqual(data['provider'], 'mapbox')
        project = self.root / 'project'
        manifest = scene_video.build(self.scene, project, config_path=config)
        self.assertEqual(manifest['provider'], data['provider'])
        runtime = json.loads((project / 'src/runtime-config.json').read_text(encoding='utf-8'))
        self.assertEqual(runtime, {'token': 'pk.synthetic'})

    def test_scene_profile_rejects_retired_credentials(self):
        config = self.write('old.json', {'provider': 'mapbox', 'mapboxToken': 'pk.synthetic'})
        with self.assertRaises(BuildError) as error:
            resolve_scene_target(self.scene, config_path=config)
        self.assertEqual(error.exception.code, 'INVALID_PROVIDER_CONFIG')
        source = {'metadata': {'dataCrs': 'wgs84'}, 'days': [{'stops': [{'coordinates': [0, 0]}]}]}
        with self.assertRaises(BuildError) as error:
            prepare_scene.prepare(source, config={'mapbox': {'mapboxToken': 'pk.synthetic'}})
        self.assertEqual(error.exception.code, 'INVALID_PROVIDER_CONFIG')

    def test_unified_scene_entry_resolves_input_and_settings_once(self):
        request = self.write('request.json', {'domain': 'scene', 'effect': 'narrative', 'provider': 'mapbox'})
        profile = self.write('profile.json', {'mapbox': {'token': 'pk.synthetic'}})
        out = self.root / 'unified.html'
        inputs = []
        read_text = Path.read_text

        def track(path, *args, **kwargs):
            if path in (profile, self.scene):
                inputs.append(path)
            return read_text(path, *args, **kwargs)

        with (
            patch.object(Path, 'read_text', track),
            patch.object(scene_plan, 'resolve_provider', wraps=scene_plan.resolve_provider) as resolver,
        ):
            result = builder.build(self.scene, request, out, config_path=profile)
        self.assertCountEqual(inputs, [self.scene, profile])
        resolver.assert_called_once()
        self.assertEqual(result['provider'], 'mapbox')
        self.assertTrue(out.is_file())

    def test_unified_scene_provider_must_agree_across_all_inputs(self):
        request = self.write('request.json', {'domain': 'scene', 'effect': 'narrative', 'provider': 'mapbox'})
        source = self.write('bound.json', {**self.spec, 'provider': 'maplibre'})
        out = self.root / 'conflict.html'
        for data, args in [(source, {}), (self.scene, {'provider': 'maplibre'})]:
            with self.assertRaises(BuildError) as error:
                builder.build(data, request, out, **args)
            self.assertEqual(error.exception.code, 'PROVIDER_CONFLICT')
            self.assertFalse(out.exists())

    def test_profile_resolution_only_embeds_the_selected_settings(self):
        config = self.write(
            'profiles.json',
            {
                'mapbox': {'token': 'pk.synthetic'},
                'maptiler': {'apiKey': 'other-profile'},
            },
        )
        scene, settings = resolve_scene_target(self.scene, provider='mapbox', config_path=config)
        self.assertEqual(scene['provider'], 'mapbox')
        self.assertEqual(settings, {'token': 'pk.synthetic'})
        with self.assertRaises(BuildError) as caught:
            resolve_scene_target(self.scene, provider='mapbox', config_path=config, token_env='TOKEN')
        self.assertEqual(caught.exception.code, 'TOKEN_SOURCE_CONFLICT')

    def test_missing_key_or_unsupported_config_never_results_in_a_default_map(self):
        for provider, code in [('mapbox', 'TOKEN_MISSING'), ('amap', 'PROVIDER_COMPONENT_REQUIRED')]:
            config = self.write('settings.json', {'provider': provider})
            for build, args in ((builder.build, (self.request,)), (scene_video.build, ())):
                target = self.root / 'result'
                with self.subTest(provider=provider, builder=build.__module__):
                    with self.assertRaises(BuildError) as caught:
                        build(self.scene, *args, target, config_path=config)
                    self.assertEqual(caught.exception.code, code)
                    self.assertFalse(target.exists())

    def test_conflicting_request_and_scene_provider_are_rejected(self):
        scene = self.write('specific.json', {**self.spec, 'provider': 'mapbox'})
        with self.assertRaises(BuildError) as caught:
            resolve_scene_target(scene, provider='maplibre')
        self.assertEqual(caught.exception.code, 'PROVIDER_CONFLICT')

    def test_video_templates_are_separate_from_component_ids(self):
        providers = CATALOG['scene']['providers']
        self.assertEqual(CATALOG['schemaVersion'], 2)
        self.assertEqual(set(providers['maplibre']['videoTemplates']), set(VIDEO_TEMPLATES))
        for name, provider in providers.items():
            for template in VIDEO_TEMPLATES:
                with self.subTest(provider=name, template=template):
                    options = dict(domain='scene', effect='narrative', provider=name, video_template=template)
                    with self.assertRaises(BuildError):
                        resolve_provider(**options, output='html')
                    if name == 'maplibre' or template == 'scene':
                        self.assertIn(template, provider['videoTemplates'])
                        self.assertEqual(resolve_provider(**options, output='video'), name)
                    else:
                        self.assertNotIn(template, provider['videoTemplates'])
                        with self.assertRaises(BuildError) as caught:
                            resolve_provider(**options, output='video')
                        self.assertEqual(caught.exception.code, 'PROVIDER_COMPONENT_REQUIRED')

    def test_single_target_generators_reject_incompatible_provider(self):
        for name, build, args in (
            ('travel-itinerary.json', itinerary.build, {}),
            ('story-timeline.json', story.build, {}),
            ('flights.json', globe_page.build, {'effect': 'flight', 'title': 'Routes'}),
            ('nobel-birthplaces.geojson', geojson_video.build, {}),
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
                prepare_globe({'type': 'FeatureCollection', 'metadata': metadata, 'features': []}, 'column')
            self.assertEqual(caught.exception.code, 'CRS_UNRESOLVED')
