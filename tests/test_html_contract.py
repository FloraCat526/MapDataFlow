"""Cross-renderer regression cases for the public HTML entry."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

from mapdataflow.builder import build
from mapdataflow.errors import BuildError
from mapdataflow.html import write_html
from test_map_providers import fixture


class HtmlContractTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.data = self.root / 'input.json'
        self.spec = self.root / 'request.json'
        self.out = self.root / 'page.html'

    def render(self, data, spec, overwrite=True):
        self.data.write_text(json.dumps(data))
        self.spec.write_text(json.dumps(spec))
        return build(self.data, self.spec, self.out, overwrite=overwrite)

    def test_scene_basemap_file_matches_inline_config_and_cannot_override_it(self):
        source = self.root / 'basemap.json'
        basemap = {'type': 'vector', 'styleUrl': 'https://example.org/styles/test.json'}
        source.write_text(json.dumps(basemap))
        for effect, file in [('itinerary', 'travel-itinerary.json'), ('story', 'story-timeline.json')]:
            with self.subTest(effect=effect):
                path = ROOT / 'examples/data' / file
                request = {'domain': 'scene', 'effect': effect}
                if effect == 'itinerary':
                    request['title'] = 'Itinerary override'
                self.spec.write_text(json.dumps(request))
                build(path, self.spec, self.out, basemap_path=source, overwrite=True)
                actual = self.out.read_bytes()
                self.assertIn(basemap['styleUrl'].encode(), actual)
                if effect == 'itinerary':
                    self.assertIn(b'<title>Itinerary override</title>', actual)
                self.spec.write_text(json.dumps({**request, 'basemap': basemap}))
                build(path, self.spec, self.out, overwrite=True)
                self.assertEqual(self.out.read_bytes(), actual)
                with self.assertRaises(BuildError) as error:
                    build(path, self.spec, self.out, basemap_path=source, overwrite=True)
                self.assertEqual(error.exception.code, 'BASEMAP_CONFIG')
                self.assertEqual(self.out.read_bytes(), actual)

    def test_rejects_file_options_for_unrelated_effects(self):
        for domain, effect, options, code in [
            ('globe', 'flight', {'basemap_path': self.root / 'absent.json'}, 'BASEMAP_CONFIG'),
            ('scene', 'narrative', {'basemap_path': self.root / 'absent.json'}, 'BASEMAP_CONFIG'),
            ('scene', 'story', {'media_root': self.root}, 'MEDIA_ROOT'),
            ('map', 'points', {'media_root': self.root}, 'MEDIA_ROOT'),
            ('globe', 'spikes', {'media_root': self.root}, 'MEDIA_ROOT'),
        ]:
            with self.subTest(effect=effect):
                self.spec.write_text(json.dumps({'domain': domain, 'effect': effect}))
                with self.assertRaises(BuildError) as error:
                    build(self.data, self.spec, self.out, **options)
                self.assertEqual(error.exception.code, code)
                self.assertFalse(self.out.exists())

    def test_category_is_a_first_class_effect_on_every_tab(self):
        spec = {
            'effect': 'points',
            'description': 'Preview',
            'title': 'Locations',
            'alternatives': [{'effect': 'category-points', 'blendMode': 'additive'}],
        }
        for provider in ('maplibre', 'mapbox'):
            result = self.render(fixture('points'), {**spec, 'provider': provider})
            self.assertEqual(result['effects'], ['points', 'category-points'])
            self.assertEqual(result['rendererOwner'], 'hybrid')
        spec['alternatives'][0]['colorBy'] = 'constant'
        with self.assertRaises(BuildError) as error:
            self.render(fixture('points'), spec)
        self.assertEqual(error.exception.code, 'CATEGORY_COLOR_REQUIRED')

    def test_foreign_geometry_members_stay_out_of_the_page(self):
        for spec in [
            {'effect': 'points'},
            {'effect': 'points', 'provider': 'baidu'},
            {'effect': 'pulse'},
            {'effect': 'choropleth', 'domain': 'globe'},
        ]:
            with self.subTest(spec=spec):
                polygon = spec['effect'] == 'choropleth'
                data = fixture('fill' if polygon else 'points')
                data['features'][0]['geometry']['internal'] = {'memo': 'LOCAL_NOTE_ONLY'}
                if spec['effect'] == 'points':
                    spec.update(title='Locations', description='Sample')
                self.render(data, spec)
                self.assertNotIn('LOCAL_NOTE_ONLY', self.out.read_text())

    def test_grid_outlines_and_panel_settings_are_typed_options(self):
        spec = {
            'effect': 'fill',
            'title': 'Areas',
            'description': 'Grid',
            'colorBy': 'value',
            'unit': 'homes',
            'compactWidth': 1100,
            'collapseInFrame': True,
            'outlineMode': 'adaptive',
        }
        self.render(fixture('fill'), spec)
        document = self.out.read_text(encoding='utf-8')
        self.assertIn('@media(max-width:1100px)', document)
        self.assertNotIn('__COMPACT_WIDTH__', document)
        for option in (
            {'outlineMode': 'custom'},
            {'compactWidth': True},
            {'compactWidth': '1100px'},
            {'collapseInFrame': 1},
            {'compactWidth': -1},
        ):
            with self.subTest(option=option), self.assertRaises(BuildError):
                self.render(fixture('fill'), {**spec, **option})
        self.assertEqual(document, self.out.read_text(encoding='utf-8'))

    def test_flight_checks_declarations_even_when_optional(self):
        spec = {'domain': 'globe', 'effect': 'flight'}
        flights = {'routes': fixture('flight')}
        self.render(flights, spec)
        prior = self.out.read_bytes()
        for conflicting in [
            {'crs': 'EPSG:3857'},
            {'metadata': {'source': {'crsResolution': {'action': 'unresolved'}}}},
        ]:
            with self.assertRaises(BuildError) as error:
                self.render({**flights, **conflicting}, spec)
            self.assertEqual(error.exception.code, 'CRS_UNRESOLVED')
            self.assertEqual(self.out.read_bytes(), prior)

    def test_globe_output_rejects_links_to_missing_or_existing_files(self):
        spec = {'domain': 'globe', 'effect': 'flight'}
        other = self.root / 'other'
        self.out.symlink_to(other)
        for overwrite in (False, True):
            with self.assertRaises(BuildError) as error:
                self.render(fixture('flight'), spec, overwrite=overwrite)
            self.assertEqual(error.exception.code, 'OUTPUT_CONFLICT')
            self.assertFalse(other.exists())
        other.write_text('keep')
        with self.assertRaises(BuildError):
            self.render(fixture('flight'), spec)
        self.assertEqual(other.read_text(), 'keep')
        self.out.unlink()
        self.data.write_text('[]')
        os.link(self.data, self.out)
        with self.assertRaises(BuildError):
            self.render(fixture('flight'), spec)
        self.assertEqual(json.loads(self.data.read_text()), fixture('flight'))

    def test_failed_publish_preserves_existing_html_and_permissions(self):
        self.out.write_text('keep')
        self.out.chmod(0o600)
        with patch.object(Path, 'replace', side_effect=OSError('simulated IO error')):
            with self.assertRaises(OSError):
                write_html(self.out, 'change', overwrite=True)
        self.assertEqual(self.out.read_text(), 'keep')
        self.assertEqual(list(self.root.iterdir()), [self.out])
        write_html(self.out, 'new', overwrite=True)
        self.assertEqual(self.out.read_text(), 'new')
        self.assertEqual(self.out.stat().st_mode & 0o777, 0o600)

    def test_malformed_records_return_json_errors_and_keep_previous_output(self):
        self.out.write_text('keep')
        for data, spec in [
            ([None], {'domain': 'globe', 'effect': 'flight'}),
            ({**fixture('points'), 'features': [None]}, {'domain': 'globe', 'effect': 'spikes'}),
            (fixture('points'), {'effect': 'pulse', 'title': None}),
        ]:
            self.data.write_text(json.dumps(data))
            self.spec.write_text(json.dumps(spec))
            result = subprocess.run(
                [
                    sys.executable,
                    str(ROOT / 'scripts/build_visual_html.py'),
                    str(self.data),
                    '--spec',
                    str(self.spec),
                    '--out',
                    str(self.out),
                    '--overwrite',
                ],
                capture_output=True,
                text=True,
            )
            self.assertEqual(result.returncode, 2)
            self.assertEqual(json.loads(result.stderr)['error']['code'], 'INVALID_INPUT')
            self.assertEqual(self.out.read_text(), 'keep')

    def test_itinerary_title_override_is_available_in_unified_requests(self):
        data = json.loads((ROOT / 'examples/data/travel-itinerary.json').read_text())
        self.render(data, {'domain': 'scene', 'effect': 'itinerary', 'title': 'New title'})
        self.assertIn('<title>New title</title>', self.out.read_text())
