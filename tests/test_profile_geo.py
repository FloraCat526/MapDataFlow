import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

from mapdataflow.builder import build as build_html
from mapdataflow.data.profile import profile
from mapdataflow.errors import BuildError

POINT = {'type': 'Point', 'coordinates': [116.4, 39.9]}
GCJ_02 = {'type': 'name', 'properties': {'name': 'GCJ-02'}}


def feature(source_id, geometry):
    return {'type': 'Feature', 'id': source_id, 'geometry': geometry, 'properties': {}}


class ProfileGeoTests(unittest.TestCase):
    def analyze(self, *, profile_options=None, **dataset_fields):
        data = {
            'type': 'FeatureCollection',
            'features': [feature('valid', POINT)],
            **dataset_fields,
        }
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'source.geojson'
            source.write_text(json.dumps(data), encoding='utf-8')
            output = root / 'output'
            result = profile(source, output, **(profile_options or {}))
            normalized = json.loads((output / 'normalized.geojson').read_text(encoding='utf-8'))
            return result, normalized

    def test_duplicate_locations_keep_their_identity_and_only_suggest_point_effects(self):
        result, normalized = self.analyze(
            metadata={'dataCrs': 'wgs84'}, features=[feature('one', POINT), feature('two', POINT)]
        )
        self.assertEqual(len(normalized['features']), 2)
        self.assertTrue(any(w.startswith('overlapping_locations:') for w in result['warnings']))
        names = [item['type'] for item in result['recommendations']]
        self.assertEqual(names.count('points'), 1)
        self.assertTrue({'column', 'grid', 'heat-surface', 'hexagon'}.issubset(names))
        self.assertNotIn('flow', names)

    def test_conflicting_source_crs_rejects_unverified_wgs84(self):
        for options in ({}, {'crs': 'wgs84'}):
            with self.subTest(options=options):
                result, normalized = self.analyze(
                    metadata={'dataCrs': 'wgs84'}, crs=GCJ_02, profile_options=options
                )
                self.assertEqual(result['status'], 'needs_crs')
                self.assertEqual(result['dataCrs'], 'unknown')
                self.assertEqual(result['source']['declaredCrs'], 'wgs84')
                self.assertEqual(result['source']['legacyCrs'], GCJ_02)
                self.assertEqual(result['source']['crsResolution']['action'], 'unresolved')
                self.assertTrue(any(warning.startswith('crs_conflict:') for warning in result['warnings']))
                self.assertEqual(normalized['metadata']['dataCrs'], 'unknown')
                self.assertEqual(normalized['features'][0]['geometry'], POINT)

    def test_corrected_source_crs_records_evidence(self):
        result, normalized = self.analyze(
            metadata={'dataCrs': 'wgs84'},
            crs=GCJ_02,
            profile_options={'crs': 'wgs84', 'crs_override_reason': 'Station metadata confirms WGS84.'},
        )
        self.assertEqual(result['status'], 'ready')
        self.assertEqual(
            result['source']['crsResolution'],
            {
                'action': 'correct-declaration',
                'reason': 'Station metadata confirms WGS84.',
                'target': 'wgs84',
                'coordinatesConverted': False,
            },
        )
        self.assertEqual(normalized['features'][0]['geometry'], POINT)

    def test_equivalent_source_crs_declarations_are_accepted(self):
        result, _ = self.analyze(
            metadata={'dataCrs': 'OGC:CRS84'},
            crs={'type': 'name', 'properties': {'name': 'EPSG:4326'}},
        )
        self.assertEqual((result['status'], result['dataCrs']), ('ready', 'wgs84'))
        self.assertNotIn('crsResolution', result['source'])

    def test_single_legacy_source_crs_is_preserved(self):
        result, _ = self.analyze(crs=GCJ_02)
        self.assertEqual((result['status'], result['dataCrs']), ('ready', 'gcj02'))
        self.assertEqual(result['source']['declaredCrs'], GCJ_02)

    def test_normalized_map_rejects_conflicting_legacy_crs(self):
        _, data = self.analyze()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / 'normalized.geojson'
            spec = root / 'spec.json'
            output = root / 'map.html'
            spec.write_text(
                json.dumps({'effect': 'points', 'title': 'Locations', 'description': 'Synthetic locations.'}),
                encoding='utf-8',
            )

            source.write_text(json.dumps({**data, 'crs': GCJ_02}), encoding='utf-8')
            with self.assertRaises(BuildError) as raised:
                build_html(source, spec, output)
            self.assertEqual(raised.exception.code, 'CRS_UNRESOLVED')
            self.assertFalse(output.exists())

            wgs84_alias = {'type': 'name', 'properties': {'name': 'EPSG:4326'}}
            source.write_text(json.dumps({**data, 'crs': wgs84_alias}), encoding='utf-8')
            self.assertEqual(build_html(source, spec, output)['features'], 1)
            self.assertTrue(output.is_file())

    def test_invalid_geometry_types_are_recorded_with_valid_rows_retained(self):
        result, normalized = self.analyze(
            features=[
                feature('valid', POINT),
                feature('invalid', {'type': ['Point'], 'coordinates': [117, 40]}),
                feature(
                    'invalid-collection',
                    {'type': 'GeometryCollection', 'geometries': [{'type': {'name': 'Point'}}]},
                ),
            ]
        )
        self.assertEqual(result['status'], 'ready')
        self.assertEqual(result['counts']['validFeatures'], 1)
        self.assertEqual(result['counts']['invalidRecords'], 2)
        self.assertEqual(
            [row['sourceId'] for row in result['invalidRows']], ['invalid', 'invalid-collection']
        )
        self.assertEqual([item['geometry'] for item in normalized['features']], [POINT])

    def test_malformed_top_level_geometry_has_input_diagnostic(self):
        with self.assertRaisesRegex(ValueError, 'JSON must be records'):
            self.analyze(type=['Point'], coordinates=[117, 40])


if __name__ == '__main__':
    unittest.main()
