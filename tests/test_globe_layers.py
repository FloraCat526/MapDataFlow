"""Verify the public globe spec and the sanitized payload used by standalone HTML."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

from mapdataflow.builder import build
from mapdataflow.bundle import bundle_modules
from mapdataflow.globe.inputs import GLOBE_EFFECTS
from mapdataflow.globe.options import RULES
from mapdataflow.providers import CATALOG


def points(values=(0, 5, 20)):
    return {
        'type': 'FeatureCollection',
        'metadata': {'dataCrs': 'wgs84'},
        'features': [
            {
                'type': 'Feature',
                'id': str(i),
                'geometry': {'type': 'Point', 'coordinates': [118 + i, 34, 1234]},
                'properties': {'value': v, 'pop': v, 'shadow': 'do-not-copy', 'name': '</script><img src=x>'},
            }
            for i, v in enumerate(values)
        ],
    }


class GlobeLayersTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.data = self.root / 'data.json'
        self.spec = self.root / 'view.json'
        self.out = self.root / 'view.html'

    def render(self, data=None, **params):
        self.data.write_text(json.dumps(points() if data is None else data))
        self.spec.write_text(json.dumps({'domain': 'globe', **params}))
        return build(self.data, self.spec, self.out, overwrite=True)

    def read(self, name):
        text = self.out.read_text(encoding='utf-8')
        return json.loads(
            text.split(f'<script id="globe-{name}" type="application/json">')[1].split('</script>')[0]
        )

    def test_each_registered_layer_can_be_generated(self):
        self.assertEqual(tuple(RULES['groups']), GLOBE_EFFECTS)
        self.assertEqual(RULES['surfaces'], CATALOG['globe']['providers']['globe.gl']['styles'])
        for effect in GLOBE_EFFECTS:
            with self.subTest(effect=effect):
                data = points()
                if effect == 'flight':
                    data = [{'source': [-180, 80], 'target': [90, -90]}]
                if effect == 'choropleth':
                    data = points([0, None])
                    for f in data['features']:
                        f['geometry'] = {'type': 'Polygon', 'coordinates': [[[0, 0], [1, 0], [1, 1], [0, 0]]]}
                result = self.render(data, effect=effect)
                self.assertEqual(result['effects'], [effect])
                self.assertEqual(result['provider'], 'globe.gl')
                self.assertEqual(self.read('config')['layers'][0]['effect'], effect)
                html = self.out.read_text(encoding='utf-8')
                label = CATALOG['globe']['providers']['globe.gl']['effectLabels'][effect]
                self.assertIn(label, html)
                self.assertEqual('h3-js.umd.js' in html, effect == 'hexagon')

    def test_place_labels_are_view_settings_independent_of_layers(self):
        provider = CATALOG['globe']['providers']['globe.gl']
        self.assertEqual(provider['labels']['modes'], RULES['labels']['mode'])
        self.assertEqual(provider['labels']['languages'], RULES['labels']['language'])
        self.render(effect='points')
        data = self.read('data')
        self.assertNotIn('labels', self.read('config'))
        for mode in provider['labels']['modes']:
            with self.subTest(mode=mode):
                labels = {
                    'mode': mode,
                    'language': 'en',
                    'cities': ['北京', 'Tokyo'],
                    'countries': ['中国', 'Japan'],
                    'highlight': '北京',
                    'fontSize': 15,
                    'maxCount': 12,
                    'color': '#eeffff',
                    'highlightColor': '#fff099',
                }
                self.render(
                    layers=[{'effect': 'points'}],
                    style='atlas-stars',
                    surface={'stars': False},
                    fieldOfView=5,
                    labels=labels,
                )
                config = self.read('config')
                self.assertEqual(config['labels'], labels)
                self.assertEqual(config['fieldOfView'], 5)
                self.assertEqual(config['surface'], {'stars': False})
                self.assertEqual(len(config['layers']), 1)
                self.assertEqual(self.read('data'), data)
                self.assertIn('id="place-mode"', self.out.read_text())

    def test_glow_is_a_marker_style_and_globe_data_is_display_only(self):
        style = {
            'radius': [0.5, 2.5],
            'color': '#fbca82',
            'glow': True,
            'intensity': [0.2, 1.4],
            'glowRadius': 9,
            'glowIntensity': 0.6,
            'glowColor': '#ff9933',
            'blend': 'additive',
        }
        for preset in RULES['surfaces']:
            with self.subTest(preset=preset):
                self.render(
                    effect='points',
                    style=preset,
                    surface={'atmosphere': False},
                    layerStyle=style,
                    valueField='pop',
                )
                cfg = self.read('config')
                self.assertEqual(cfg['style'], preset)
                self.assertEqual(cfg['layers'][0]['style'], style)
                self.assertNotIn('valueField', cfg['layers'][0])
                html = self.out.read_text(encoding='utf-8')
                self.assertNotIn('do-not-copy', html)
                self.assertNotIn('</script><img', html)
                f = self.read('data')[0]['features'][0]
                self.assertEqual(f['geometry']['coordinates'], [118, 34])
                self.assertEqual(f['properties'], {'__viz': {'label': '</script><img src=x>', 'value': 0}})

    def test_named_sources_filters_and_shared_data(self):
        data = {
            'sources': {
                'cities': points(),
                'routes': [{'source': [1, 2], 'target': [3, 4], 'flow': 15, 'private': 'secret'}],
            }
        }
        layers = [
            {'effect': 'heatmap', 'source': 'cities'},
            {'effect': 'column', 'source': 'cities', 'valueField': 'pop', 'filter': {'min': 5}},
            {
                'effect': 'pulse',
                'source': 'cities',
                'valueField': 'pop',
                'visible': False,
                'filter': {'min': 5},
            },
            {'effect': 'flight', 'source': 'routes', 'valueField': 'flow', 'style': {'width': [0.05, 0.4]}},
        ]
        out = self.render(data, layers=layers, style='atlas-dark', center=[12, 33, 1.9])
        self.assertEqual(out['count'], 3)
        self.assertEqual(out['effects'], ['heatmap', 'column', 'pulse', 'flight'])
        cfg = self.read('config')
        self.assertEqual([layer['dataset'] for layer in cfg['layers']], [0, 1, 1, 2])
        self.assertEqual(cfg['layers'][1]['filter'], {'min': 5})
        self.assertFalse(cfg['layers'][2]['visible'])
        datasets = self.read('data')
        self.assertEqual([f['properties']['__viz']['value'] for f in datasets[0]['features']], [1, 1, 1])
        self.assertNotIn('id', datasets[0]['features'][0])
        self.assertNotIn('label', datasets[0]['features'][0]['properties']['__viz'])
        self.assertEqual([f['id'] for f in datasets[1]['features']], ['1', '2'])
        self.assertEqual(datasets[2][0]['value'], 15)
        self.assertNotIn('private', datasets[2][0])

    def test_weighted_surfaces_and_grid_bindings(self):
        for layer in [
            {'effect': 'heat-surface', 'style': {'height': 0.2, 'bandwidth': 2}},
            {'effect': 'hexagon', 'style': {'resolution': 4, 'aggregation': 'sum'}},
        ]:
            with self.subTest(layer=layer):
                self.render(layers=[{**layer, 'valueField': 'pop'}])
                dataset = self.read('data')[0]
                self.assertEqual(dataset['features'][2]['properties']['__viz']['value'], 20)
                if layer['effect'] == 'heat-surface':
                    self.assertEqual(self.read('config')['layers'][0]['weight'], 'value')

    def test_heat_surface_uses_filtered_weights_or_counts_and_omits_point_identity(self):
        style = {
            'bandwidth': 1.48,
            'height': 0.22,
            'heightScale': 'sqrt',
            'threshold': 0.065,
            'sharpness': 1.5,
            'intensity': 1.2,
            'colors': ['#1327b0', '#ff2820'],
            'pickable': True,
        }
        self.render(effect='heat-surface', valueField='pop', filter={'min': 5}, layerStyle=style)
        layer = self.read('config')['layers'][0]
        self.assertEqual(layer['style'], style)
        self.assertEqual(layer['weight'], 'value')
        features = self.read('data')[0]['features']
        self.assertEqual([f['properties']['__viz'] for f in features], [{'value': 5}, {'value': 20}])
        self.assertTrue(all('id' not in f for f in features))
        self.render(effect='heat-surface')
        self.assertEqual(self.read('config')['layers'][0]['weight'], 'count')
        self.assertEqual(
            [f['properties']['__viz']['value'] for f in self.read('data')[0]['features']], [1, 1, 1]
        )

    def test_motion_settings_are_preserved_per_globe_layer(self):
        styles = {
            'bubble': {'duration': 3000, 'breathIntensity': 0.8},
            'pulse': {'duration': 2250, 'rings': 2, 'breathIntensity': 0.95},
            'column': {'riseDuration': 1620, 'riseDelay': 120},
            'hexagon': {'aggregation': 'sum', 'riseDuration': 1300, 'riseDelay': 420},
            'heat-surface': {'riseDuration': 0},
        }
        self.render(
            autoRotate=False,
            motion=True,
            layers=[
                {'effect': effect, 'valueField': 'pop', 'style': style} for effect, style in styles.items()
            ],
        )
        cfg = self.read('config')
        self.assertTrue(cfg['motion'])
        self.assertFalse(cfg['autoRotate'])
        self.assertEqual({layer['effect']: layer['style'] for layer in cfg['layers']}, styles)
        self.render(layers=[{'effect': 'pulse', 'motion': False}])
        self.assertFalse(self.read('config')['layers'][0]['motion'])

    def test_invalid_styles_data_and_provider_conflicts_leave_output_untouched(self):
        self.out.write_text('preserve')
        point = {'effect': 'points'}
        cases = [
            {**point, 'style': 'unknown'},
            {**point, 'surface': {'stars': 'true'}},
            {**point, 'labels': None},
            {**point, 'labels': {'mode': 'all'}},
            {**point, 'labels': {'language': 'xx'}},
            {**point, 'labels': {'fontSize': 0}},
            {**point, 'labels': {'maxCount': True}},
            {**point, 'labels': {'cities': ['中国']}},
            {**point, 'labels': {'countries': ['北京']}},
            {**point, 'labels': {'highlight': 'unknown'}},
            {**point, 'layerStyle': {'labels': {'mode': 'both'}}},
            {**point, 'fieldOfView': 4},
            {**point, 'fieldOfView': 86},
            {**point, 'surface': {'dotSpacing': -1}},
            {**point, 'layerStyle': {'glow': 1}},
            {**point, 'layerStyle': {'radius': [0, 3]}},
            {**point, 'layerStyle': {'color': '#000000', 'colors': ['#ffffff']}},
            {**point, 'layerStyle': {'getColor': 'callback'}},
            {**point, 'valueField': 'absent'},
            {**point, 'filter': {'min': 31}},
            {**point, 'maxValue': 0, 'minValue': 1},
            {**point, 'layers': [point]},
            {'layers': [point, point]},
            {'layers': [point, 'invalid']},
            {'layers': [point, {'effect': 'heat-surface', 'source': 'missing'}]},
            {'effect': 'heatmap', 'weight': 'count', 'valueField': 'pop'},
            {'effect': 'heat-surface', 'weight': 'count', 'filter': {'min': 1}},
            {'effect': 'heat-surface', 'minValue': 2},
            {'effect': 'bubble', 'valueField': 'pop', 'layerStyle': {'breathIntensity': -1}},
            {'effect': 'pulse', 'layerStyle': {'breathIntensity': 1.1}},
            {'effect': 'column', 'valueField': 'pop', 'layerStyle': {'riseDuration': -1}},
            {'effect': 'heat-surface', 'layerStyle': {'riseDelay': 120001}},
            {'effect': 'heat-surface', 'layerStyle': {'riseDelay': True}},
            {'effect': 'heatmap', 'layerStyle': {'riseDuration': 1000}},
            {'effect': 'hexagon', 'layerStyle': {'riseDelay': -1}},
            {'effect': 'heat-surface', 'layerStyle': {'sides': 16}},
            {'effect': 'heat-surface', 'layerStyle': {'height': [0.1, 0.2]}},
            {'effect': 'heat-surface', 'layerStyle': {'threshold': 1}},
            {'effect': 'heat-surface', 'layerStyle': {'heightScale': 'power'}},
            {'effect': 'heat-surface', 'layerStyle': {'sharpness': 0.9}},
            {'effect': 'heatmap', 'layerStyle': {'sharpness': 2}},
            {'effect': 'hexagon', 'valueField': 'pop'},
            {'effect': 'hexagon', 'layerStyle': {'resolution': 16}},
            {'effect': 'column', 'provider': 'mapbox'},
            {'effect': 'points', 'style': 'satellite-night'},
            {'effect': 'pulse', 'style': 'satellite-day', 'surface': {'landColor': '#aaaaaa'}},
        ]
        for options in cases:
            with self.subTest(params=options), self.assertRaises(ValueError):
                self.render(**options)
            self.assertEqual(self.out.read_text(), 'preserve')
        for effect in ('heat-surface', 'bubble', 'heatmap'):
            with self.subTest(effect=effect), self.assertRaises(ValueError):
                self.render(points([-1]), effect=effect, valueField='pop')
        with self.assertRaises(ValueError):
            self.render(
                [{'source': [0, 0], 'target': [1, 1]}], effect='flight', layerStyle={'width': [0.1, 0.4]}
            )
        with self.assertRaises(ValueError):
            self.render(
                {'sources': {'a': {**points(), 'provider': 'amap'}}},
                layers=[{'source': 'a', 'effect': 'points'}],
            )

    def test_inline_json_imports_stay_under_src_and_cannot_break_out_of_script(self):
        src = self.root / 'src'
        src.mkdir()
        for name, value in (('../other.json', 'hello'), ('./other.json', '</script>')):
            (src / name).write_text(json.dumps(value))
            (src / 'view.mjs').write_text(f"import rules from '{name}' with {{ type: 'json' }};\n")
            with self.subTest(file=name), self.assertRaises(ValueError):
                bundle_modules(self.root, ['view.mjs'])
