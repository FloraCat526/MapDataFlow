"""Offline acceptance checks for provider selection and HTML generation."""

import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

from mapdataflow.builder import build
from mapdataflow.errors import BuildError
from mapdataflow.map.page import MAP_EFFECTS
from mapdataflow.providers import CATALOG, MAP_PROVIDERS, resolve_provider


def fixture(effect):
    a, b, c = [116.4, 39.9], [116.45, 39.92], [116.5, 39.87]
    if effect == 'flight':
        return [{'id': 'route', 'source': a, 'target': b}]
    if effect in ('extrusion', 'fill'):
        kind, coords = 'Polygon', [[a, b, c, a]]
    elif effect == 'line':
        kind, coords = 'LineString', [a, b]
    else:
        kind, coords = 'Point', a
    return {
        'type': 'FeatureCollection',
        'metadata': {'dataCrs': 'wgs84'},
        'features': [
            {
                'type': 'Feature',
                'id': 'record',
                'geometry': {'type': kind, 'coordinates': coords},
                'properties': {
                    'private': 'DO_NOT_COPY',
                    '__viz': {'label': '</script>', 'category': 'A', 'value': 2},
                },
            }
        ],
    }


class MapProviderTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.serial = 0

    def write(self, name, data):
        file = self.folder / name
        file.write_text(json.dumps(data), encoding='utf-8')
        return file

    def render(self, effect, provider=None, config=None, **options):
        self.serial += 1
        spec = {'effect': effect, 'title': 'Synthetic'}
        if effect not in ('flight', 'pulse', 'radar', 'hexagon'):
            spec.update(description='Synthetic features', unit='items')
        if effect == 'heatmap':
            spec['weight'] = 'count'
        if effect == 'extrusion':
            spec['heightScale'] = 2
        return build(
            self.write('data.json', fixture(effect)),
            self.write('spec.json', {**spec, **options}),
            self.folder / f'page-{self.serial}.html',
            provider=provider,
            config_path=self.write('runtime.json', config) if config is not None else None,
        )

    def test_dependency_selection_includes_alternative_renderers(self):
        def page(effect, **options):
            return Path(self.render(effect, **options)['html']).read_text(encoding='utf-8')

        for provider in ('mapbox', 'maplibre'):
            regular = page('points', provider=provider, locale='en')
            self.assertNotIn('class FlightLayer', regular)
            self.assertNotIn('function mountAdditivePoints', regular)
            self.assertNotIn('Expand地图', regular)
            self.assertIn('Zoom in on cluster', regular)
            self.assertIn('Basemap or data layer validation failed', regular)
            layered = page(
                'points', provider=provider, alternatives=[{'effect': 'points', 'blendMode': 'additive'}]
            )
            self.assertIn('function mountAdditivePoints', layered)
            self.assertNotIn('class FlightLayer', layered)
        pulse = page('pulse')
        self.assertIn('class PulsePointLayer', pulse)
        self.assertNotIn('function mountGlLayer', pulse)

    def test_map_effects_share_output_and_basemap_handling(self):
        data = self.write('data.json', fixture('pulse'))
        spec = self.write('spec.json', {'effect': 'pulse'})
        basemap = self.write('basemap.json', {'type': 'vector'})
        out = self.folder / 'output.html'
        out.write_text('original')
        with self.assertRaises(ValueError):
            build(data, spec, out)
        with self.assertRaises(BuildError):
            build(data, spec, out, provider='google', overwrite=True)
        self.assertEqual(out.read_text(), 'original')
        with self.assertRaises(BuildError) as error:
            build(data, spec, data, overwrite=True)
        self.assertEqual(error.exception.code, 'OUTPUT_CONFLICT')
        result = build(data, spec, out, basemap_path=basemap, overwrite=True)
        self.assertEqual(Path(result['html']), out.resolve())
        self.assertIn('class PulsePointLayer', out.read_text())

    def test_omitted_and_explicit_provider_matrix(self):
        expected = {'maplibre': 13, 'mapbox': 9, 'amap': 6, 'baidu': 6, 'google': 5, 'tencent': 5}
        self.assertEqual(set(expected), set(MAP_PROVIDERS))
        self.assertEqual(len(MAP_EFFECTS), 13)
        for requested in [None, *MAP_PROVIDERS]:
            selected = requested or 'maplibre'
            supported = CATALOG['map']['providers'][selected]['effects']
            self.assertEqual(len(supported), expected[selected])
            for effect in MAP_EFFECTS:
                with self.subTest(provider=requested, effect=effect):
                    if effect not in supported:
                        with self.assertRaises(BuildError) as error:
                            self.render(effect, requested)
                        self.assertEqual(error.exception.code, 'PROVIDER_COMPONENT_REQUIRED')
                        self.assertFalse((self.folder / f'page-{self.serial}.html').exists())
                        continue
                    result = self.render(effect, requested)
                    self.assertEqual(result['provider'], selected)
                    self.assertEqual(result['effects'], [effect])
                    state = 'pending-browser' if selected == 'maplibre' else 'pending-key'
                    self.assertEqual(result['verification'], state)
                    document = Path(result['html']).read_text(encoding='utf-8')
                    self.assertNotIn('DO_NOT_COPY', document)
                    if selected == 'maplibre':
                        self.assertIn('tiles.openfreemap.org/styles/', document)
                    elif selected == 'mapbox':
                        self.assertIn('api.mapbox.com/mapbox-gl-js/', document)
                    else:
                        self.assertNotIn('openfreemap.org', document)
                        payload = re.search(r'<script id="payload"[^>]*>(.*?)</script>', document, re.S)
                        self.assertIsNotNone(payload)
                        request = json.loads(payload[1])
                        self.assertEqual(request['provider'], selected)
                        self.assertEqual(request['spec']['effect'], effect)

    def test_renderer_ownership_matches_additive_points(self):
        native = self.render('points')
        hybrid = self.render('points', blendMode='additive')
        self.assertEqual(native['rendererOwner'], 'provider-native')
        self.assertEqual(native['supplements'], [])
        self.assertEqual(hybrid['rendererOwner'], 'hybrid')
        self.assertTrue(any('deck.gl' in url for url in hybrid['supplements']))

    def test_profiles_and_region_states(self):
        for effect in ('points', 'pulse'):
            self.assertEqual(self.render(effect, config={'provider': 'maplibre'})['provider'], 'maplibre')
        chosen = self.render(
            'points', 'amap', {'amap': {'key': 'synthetic'}, 'google': {'key': 'NOT_SELECTED'}}
        )
        self.assertEqual(chosen['verification'], 'pending-configuration')
        self.assertEqual(chosen['missing'], ['region'])
        self.assertNotIn('NOT_SELECTED', Path(chosen['html']).read_text(encoding='utf-8'))
        for provider, crs in [('amap', 'gcj02'), ('baidu', 'bd09'), ('tencent', 'gcj02')]:
            result = self.render(
                'line', config={provider: {'key': 'synthetic', 'region': 'mainland'}}, opacity=0.5
            )
            self.assertEqual(result['targetCrs'], crs)
            self.assertEqual(result['verification'], 'pending-browser')
        for cfg in [{'provider': 'mapbox', 'token': 'pk.synthetic'}, {'mapbox': {'token': 'pk.synthetic'}}]:
            result = self.render('points', config=cfg)
            self.assertEqual(result['provider'], 'mapbox')
            self.assertTrue(result['containsBrowserToken'])

    def test_mapbox_environment_token_needs_a_provider(self):
        data = self.write('points.json', fixture('points'))
        spec = self.write('request.json', {'effect': 'points', 'title': 'Stores', 'description': 'Locations'})
        out = self.folder / 'map.html'
        with patch.dict(os.environ, {'MAP_TOKEN': 'pk.synthetic'}):
            with self.assertRaises(BuildError) as error:
                build(data, spec, out, token_env='MAP_TOKEN')
            self.assertEqual(error.exception.code, 'PROVIDER_REQUIRED')
            self.assertFalse(out.exists())
            result = build(data, spec, out, provider='mapbox', token_env='MAP_TOKEN')
        self.assertEqual(result['provider'], 'mapbox')
        self.assertTrue(result['containsBrowserToken'])
        self.assertIn('api.mapbox.com/mapbox-gl-js/', out.read_text(encoding='utf-8'))

    def test_no_provider_or_weight_substitution(self):
        for effect, provider, config, options, code in [
            ('points', 'maplibre', {'provider': 'amap'}, {}, 'CONFIG_PROVIDER_CONFLICT'),
            ('points', None, {'amap': {}, 'google': {}}, {}, 'AMBIGUOUS_PROVIDER'),
            ('points', None, {'amapKey': 'unknown'}, {}, 'INVALID_PROVIDER_CONFIG'),
            ('points', None, {'mapboxToken': 'pk.synthetic'}, {}, 'INVALID_PROVIDER_CONFIG'),
            ('points', 'mapbox', {'mapboxToken': 'pk.synthetic'}, {}, 'INVALID_PROVIDER_CONFIG'),
            ('points', None, {'mapbox': {'mapboxToken': 'pk.synthetic'}}, {}, 'INVALID_PROVIDER_CONFIG'),
            ('points', 'amap', {'secret': 'never include'}, {}, 'INVALID_PROVIDER_CONFIG'),
            ('heatmap', 'baidu', {}, {'weight': 'value'}, 'UNSUPPORTED_WEIGHT'),
            ('heatmap', 'amap', {}, {'weight': 'value'}, 'UNSUPPORTED_WEIGHT'),
            ('points', 'google', {}, {'basemap': {'type': 'terrain'}}, 'BASEMAP_CONFIG'),
            ('points', 'google', {}, {'glow': True}, 'UNSUPPORTED_VISUAL_OPTIONS'),
        ]:
            with self.subTest(provider=provider, code=code), self.assertRaises(BuildError) as error:
                self.render(effect, provider, config, **options)
            self.assertEqual(error.exception.code, code)
        with self.assertRaises(BuildError):
            resolve_provider(domain='map', effect='points', requested='amap', provider='google')

    def test_one_spec_envelope_across_domains(self):
        for domain, effect, data, provider in [
            ('globe', 'flight', 'data/flights.json', 'globe.gl'),
            ('scene', 'itinerary', 'data/travel-itinerary.json', 'maplibre'),
            ('scene', 'story', 'data/story-timeline.json', 'maplibre'),
            ('scene', 'narrative', 'specs/mountain-flyover.scene.json', 'maplibre'),
        ]:
            with self.subTest(domain=domain, effect=effect):
                spec = self.write('spec.json', {'domain': domain, 'effect': effect, 'output': 'html'})
                result = build(ROOT / 'examples' / data, spec, self.folder / (effect + '.html'))
                self.assertEqual(result['provider'], provider)
                self.assertEqual(result['effects'], [effect])
                self.assertTrue(Path(result['html']).is_file())
