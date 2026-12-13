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
    def test_gallery_and_portable_site_share_the_catalog(self):
        gallery = ROOT / 'examples'
        catalog = json.loads((gallery / 'catalog.json').read_text(encoding='utf-8'))
        source = (gallery / 'index.html').read_text(encoding='utf-8')
        with tempfile.TemporaryDirectory() as tmp:
            site = Path(tmp) / 'site'
            subprocess.run(
                [
                    sys.executable, '-B', '-c',
                    'from build_gallery import export_site; import sys; export_site(sys.argv[1], sys.argv[2])',
                    str(site), '/mapdataflow-demos/',
                ],
                cwd=gallery,
                check=True,
            )
            published = (site / 'index.html').read_text(encoding='utf-8')
            self.assertEqual(published.replace('<base href="/mapdataflow-demos/">', ''), source)
            links = GalleryLinks()
            links.feed(published)
            for group in catalog['categories']:
                self.assertEqual(links.groups[group['id']], [f'maps/{view}.html' for view in group['cases']])
                for view in group['cases']:
                    page = (site / 'maps' / f'{view}.html').read_text(encoding='utf-8')
                    self.assertEqual(page.count('../js/demo-frame.js'), 1)
                    self.assertTrue((site / 'assets' / 'thumbnails' / f'{view}.jpg').is_file())
            for file in ('js/gallery.js', 'css/gallery.css', 'js/demo-frame.js', 'js/globe-demo.js',
                         'assets/icons.svg', 'licenses/phosphor-LICENSE', 'LICENSE', 'SOURCES.md'):
                self.assertTrue((site / file).is_file(), file)
            self.assertFalse(any(site.rglob('*.py')))
            self.assertFalse((site / 'specs').exists())
            self.assertFalse((site / 'templates').exists())
            self.assertFalse((site / 'catalog.json').exists())
            records = json.loads((site / 'manifest.json').read_text(encoding='utf-8'))['data']
            self.assertCountEqual(
                [record['file'] for record in records],
                [path.relative_to(site).as_posix() for path in (site / 'data').iterdir()],
            )

    def test_globe_panel_and_default_labels(self):
        for name, panel, mode in [
            ('flights', 'routes', 'cities'),
            ('lights', 'night', 'countries'),
            ('countries', 'population', 'none'),
            ('cities', 'urban', 'cities'),
            ('nobel', 'nobel', 'cities'),
        ]:
            with self.subTest(name=name):
                html = (ROOT / 'examples/maps' / f'globe-{name}.html').read_text(encoding='utf-8')
                self.assertIn(f'<section class="panel {panel}"', html)
                config = html.split('id="globe-config" type="application/json">', 1)[1].split('</script>', 1)[0]
                self.assertEqual(json.loads(config)['labels']['mode'], mode)

    def test_night_lights_use_distinct_pixels_and_embed_only_the_brightest_group(self):
        gallery = ROOT / 'examples'
        raster = json.loads((gallery / 'data/night-lights.json').read_text(encoding='utf-8'))
        width, height = raster['width'], raster['height']
        self.assertEqual((width, height), (13500, 6750))
        levels = raster['byGray']
        samples = [index for group in levels.values() for index in group]
        self.assertEqual(len(samples), 100957)
        self.assertEqual(len(set(samples)), len(samples))
        self.assertTrue(all(0 <= index < width * height for index in samples))
        self.assertTrue(all(1 <= int(k) <= 255 for k in levels))
        self.assertEqual(sum(len(v) for k, v in levels.items() if int(k) >= 64), 40202)
        self.assertEqual(len(levels['255']), 8172)
        html = (gallery / 'maps/globe-lights.html').read_text(encoding='utf-8')
        data = html.split('id="globe-data" type="application/json">', 1)[1].split('</script>', 1)[0]
        points = json.loads(data)[0]['features']
        self.assertEqual(len(points), len(levels['255']))
        for index, point in zip(levels['255'], points):
            y, x = divmod(index, width)
            lon, lat = point['geometry']['coordinates']
            self.assertAlmostEqual(lon, (x + 0.5) * 360 / width - 180, places=5)
            self.assertAlmostEqual(lat, 90 - (y + 0.5) * 180 / height, places=5)
            self.assertEqual(point['properties']['__viz']['value'], 255)

    def test_nobel_birthplaces_are_unique_and_match_the_embedded_roster(self):
        gallery = ROOT / 'examples'
        data = json.loads((gallery / 'data/nobel-birthplaces.geojson').read_text(encoding='utf-8'))
        features = data['features']
        self.assertEqual(len(features), 646)
        positions = {tuple(f['geometry']['coordinates']) for f in features}
        self.assertEqual(len(positions), len(features))
        self.assertTrue(all(-180 <= x <= 180 and -90 <= y <= 90 for x, y in positions))
        html = (gallery / 'maps/globe-nobel.html').read_text(encoding='utf-8')
        self.assertIn('<section class="panel nobel"', html)
        config = json.loads(html.split('id="globe-config" type="application/json">', 1)[1].split('</script>', 1)[0])
        self.assertEqual(config['style'], 'atlas-light')
        layers = {layer['id']: layer for layer in config['layers']}
        pulse = layers['nobel-many']
        self.assertEqual(pulse['effect'], 'pulse')
        self.assertEqual(pulse['filter'], {'min': 10})
        self.assertGreaterEqual(pulse['style']['rings'], 2)
        self.assertGreater(pulse['style']['pulseRadius'], max(pulse['style']['radius']))
        self.assertTrue(set(config['labels']['cities']) <= {f['properties']['name'] for f in features})
        roster = json.loads(html.split('id="nobel-roster">', 1)[1].split('</script>', 1)[0])
        self.assertEqual(roster['unlocated'], data['metadata']['unlocated'])
        points = json.loads(html.split('id="globe-data" type="application/json">', 1)[1].split('</script>', 1)[0])
        mapped = [f for layer in points for f in layer['features']]
        self.assertCountEqual([f['id'] for f in mapped], [f['id'] for f in features])
        for f in mapped:
            self.assertEqual(f['properties']['__viz']['value'], len(roster['places'][f['id']]))
        people = [person for group in roster['places'].values() for person in group]
        self.assertEqual(len(people), 974)
        people.extend(roster['unlocated'])
        self.assertEqual(len(people), 1000)
        self.assertEqual(len({p['id'] for p in people}), 1000)
        awards = [item for p in people for item in p['awards']]
        self.assertEqual(len(awards), 1005)
        self.assertEqual((min(awards)[0], max(awards)[0]), (1901, 2026))
        for category, count in [('physics', 230), ('chemistry', 200), ('medicine', 235),
                                ('literature', 123), ('peace', 113), ('economics', 101)]:
            self.assertEqual(sum(any(c == category for _, c in p['awards']) for p in people), count)

    def test_worldpop_columns_and_country_lookup(self):
        gallery = ROOT / 'examples'
        grid = json.loads((gallery / 'data/population-grid.json').read_text(encoding='utf-8'))
        self.assertEqual((grid['year'], grid['step']), (2024, 0.5))
        cells = grid['cells']
        self.assertEqual(len(cells), 50723)
        indices = set()
        for lon, lat, value in cells:
            self.assertTrue(-180 <= lon < 180 and -60 < lat <= 84)
            self.assertTrue(isinstance(value, int) and value > 0)
            indices.add((int((lon + 180) / grid['step']), int((84 - lat) / grid['step'])))
        self.assertEqual(len(indices), len(cells))
        self.assertEqual(sum(cell[2] for cell in cells), 8126790790)
        self.assertEqual(max(cells, key=lambda cell: cell[2]), [77.225, 28.657, 29486060])
        html = (gallery / 'maps/globe-countries.html').read_text(encoding='utf-8')
        self.assertIn('<section class="panel population"', html)
        data = html.split('id="globe-data" type="application/json">', 1)[1].split('</script>', 1)[0]
        regions = json.loads(data)[0]['features']
        self.assertEqual(len(regions), 177)
        self.assertEqual(sum(r['properties']['__viz']['value'] is not None for r in regions), 169)

    def test_fixed_population_sample(self):
        folder = ROOT / 'examples' / 'data'
        urban = json.loads((folder / 'urban.geojson').read_text(encoding='utf-8'))['features']
        self.assertEqual(len(urban), 589)
        self.assertEqual(len({item['id'] for item in urban}), len(urban))
        for year, million, ten_million in [(1950, 78, 2), (1975, 181, 3), (2000, 378, 16)]:
            values = [row['properties'][f'p{year}'] for row in urban]
            self.assertGreater(min(values), 0)
            self.assertEqual(sum(value >= 1_000_000 for value in values), million)
            self.assertEqual(sum(value >= 10_000_000 for value in values), ten_million)

    def test_storm_tracks_preserve_observation_times_and_gaps(self):
        from datetime import datetime, timedelta

        storms = json.loads((ROOT / 'examples/data/storms.json').read_text(encoding='utf-8'))
        self.assertEqual(len({s['id'] for s in storms}), 70)
        self.assertEqual(sum(len(s['points']) for s in storms), 1559)
        for year, count, typhoons in [(2023, 17, 10), (2024, 26, 13), (2025, 27, 13)]:
            rows = [s for s in storms if s['year'] == year]
            self.assertEqual(len(rows), count)
            self.assertEqual(sum(s['peak'] >= 64 for s in rows), typhoons)
        for storm in storms:
            self.assertEqual(storm['peak'], max(p[2] for p in storm['points']))
            times = [datetime.fromisoformat(p[3].replace('Z', '+00:00')) for p in storm['points']]
            for index, (a, b) in enumerate(zip(times, times[1:]), 1):
                self.assertLess(a, b)
                self.assertEqual(index in storm['breaks'], b - a > timedelta(hours=6))
        self.assertEqual({s['name']: s['breaks'] for s in storms if s['breaks']},
                         {'MITAG': [1], 'CO-MAY': [9]})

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
