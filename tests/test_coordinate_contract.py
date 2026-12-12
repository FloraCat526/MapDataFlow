import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

from mapdataflow.coordinates import require_wgs84, target_crs
from mapdataflow.errors import BuildError
from mapdataflow.map.maplibre_inputs import prepare


class CoordinateContractTests(unittest.TestCase):
    def test_require_verified_wgs84_without_conflicts(self):
        valid = {'dataCrs': 'wgs84'}
        for data in [
            {},
            {'metadata': {'dataCrs': 'gcj02'}},
            {'metadata': {**valid, 'status': 'needs_crs'}},
            {'metadata': {**valid, 'source': {'crsResolution': {'action': 'unresolved'}}}},
            {'metadata': {**valid, 'source': {'crsResolution': None}}},
            {'metadata': valid, 'crs': 'EPSG:3857'},
        ]:
            with self.subTest(data=data), self.assertRaises(BuildError) as error:
                require_wgs84(data)
            self.assertEqual(error.exception.code, 'CRS_UNRESOLVED')
        require_wgs84({'metadata': valid, 'crs': 'EPSG:4326'})
        require_wgs84({'metadata': {**valid, 'source': 'https://example.org/gallery'}})

    def test_effects_require_metadata_and_preserve_normalized_od_arrays(self):
        data = {
            'type': 'FeatureCollection',
            'features': [
                {'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [116.4, 39.9]}},
            ],
        }
        for effect in ('pulse', 'radar', 'hexagon'):
            with self.subTest(effect=effect), self.assertRaises(BuildError) as error:
                prepare(data, effect)
            self.assertEqual(error.exception.code, 'CRS_UNRESOLVED')
            clean, _ = prepare({**data, 'metadata': {'dataCrs': 'wgs84'}}, effect)
            self.assertEqual(len(clean['features']), 1)
        routes = [{'id': 'a', 'source': [10, 10], 'target': [12, 12]}]
        self.assertEqual(prepare(routes, 'flight')[0], routes)

    def test_target_datum_depends_on_provider_and_verified_region(self):
        for provider, crs in [('amap', 'gcj02'), ('baidu', 'bd09'), ('tencent', 'gcj02')]:
            self.assertIsNone(target_crs(provider))
            self.assertEqual(target_crs(provider, 'mainland'), crs)
            self.assertEqual(target_crs(provider, 'overseas'), 'wgs84')
        for provider in ['google', 'mapbox', 'maplibre']:
            self.assertEqual(target_crs(provider), 'wgs84')
            self.assertEqual(target_crs(provider, 'mainland'), 'wgs84')
        with self.assertRaises(BuildError):
            target_crs('amap', 'mixed')
        with self.assertRaises(BuildError):
            target_crs('unknown')


if __name__ == '__main__':
    unittest.main()
