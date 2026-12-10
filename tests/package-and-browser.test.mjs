import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const require = createRequire(import.meta.url);
const repo = fileURLToPath(new URL('../', import.meta.url));
const maplibreScript = require.resolve('maplibre-gl');

function run(binary, args) {
  return execFileSync(binary, args, {cwd: repo, encoding: 'utf8', timeout: 30000});
}

test('the packaged Skill turns a CSV into a working interactive map', {timeout: 90000}, async () => {
  const work = await mkdtemp(join(tmpdir(), 'mapdataflow-package-test-'));
  try {
    const packArgs = ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', work];
    const packOutput = process.env.npm_execpath
      ? run(process.execPath, [process.env.npm_execpath, ...packArgs])
      : run('npm', packArgs);
    const [pack] = JSON.parse(packOutput);
    const unpacked = join(work, 'unpacked');
    await mkdir(unpacked);
    run('tar', ['-xf', join(work, pack.filename), '-C', unpacked]);

    const skills = join(work, 'skills');
    run(process.execPath, [join(unpacked, 'package', 'bin', 'geo-data-viz.mjs'), 'install', '--dir', skills]);
    const scripts = join(skills, 'geo-data-viz', 'scripts');
    const input = join(work, 'locations.csv');
    await writeFile(input, [
      'name,longitude,latitude,visits,type',
      'Cedar,103.82,1.34,120,retail',
      'Maple,103.84,1.35,80,retail',
      'Pine,103.88,1.38,95,service',
      'Invalid,999,1.32,40,service',
    ].join('\n') + '\n');

    const profileDir = join(work, 'profile');
    const profile = JSON.parse(run('python3', [join(scripts, 'profile_geo.py'), input,
      '--crs', 'wgs84', '--lng-field', 'longitude', '--lat-field', 'latitude',
      '--value-field', 'visits', '--label-field', 'name', '--category-field', 'type', '--out-dir', profileDir,
    ]));
    assert.equal(profile.counts.validFeatures, 3);
    assert.equal(profile.counts.invalidRecords, 1);

    const spec = join(work, 'visual-spec.json');
    await writeFile(spec, JSON.stringify({
      title: 'Store locations',
      description: 'Synthetic store locations and their visit counts.',
      effect: 'points',
      colorBy: 'category',
      unit: 'visits',
      alternatives: [{effect: 'bubble'}],
    }));
    const map = join(work, 'map.html');
    const result = JSON.parse(run('python3', [join(scripts, 'build_visual_html.py'),
      join(profileDir, 'normalized.geojson'), '--spec', spec, '--out', map,
    ]));
    assert.equal(result.provider, 'maplibre');
    assert.deepEqual(result.effects, ['points', 'bubble']);

    const {version} = JSON.parse(await readFile(join(dirname(maplibreScript), '..', 'package.json'), 'utf8'));
    assert.equal(result.sdkVersion, version, 'Update the test SDK together with the generator SDK');
    const sdkUrl = 'https://unpkg.com/maplibre-gl@' + version + '/dist/maplibre-gl';
    const browser = await chromium.launch({
      executablePath: process.env.MAPDATAFLOW_CHROMIUM_PATH,
      args: ['--use-gl=angle', '--use-angle=swiftshader'],
    });
    try {
      const page = await browser.newPage({viewport: {width: 1440, height: 900}});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route(sdkUrl + '.js', route => route.fulfill({path: maplibreScript, contentType: 'text/javascript'}));
      await page.route(sdkUrl + '.css', route => route.fulfill({
        path: join(dirname(maplibreScript), 'maplibre-gl.css'),
        contentType: 'text/css',
      }));
      await page.route('https://tiles.openfreemap.org/styles/*', route => route.fulfill({
        json: {version: 8, sources: {}, layers: [{
          id: 'background',
          type: 'background',
          paint: {'background-color': route.request().url().endsWith('/dark') ? '#15212b' : '#f5f5f5'},
        }]},
      }));

      await page.goto(pathToFileURL(map).href);
      const waitForMap = expected => page.waitForFunction(wanted => {
        const output = document.querySelector('#verification')?.textContent;
        if (!output || document.querySelector('#status')?.dataset.state !== 'rendered') return false;
        const proof = JSON.parse(output);
        return proof.registered && proof.tilesLoaded && Object.entries(wanted).every(([key, value]) => proof[key] === value);
      }, expected, {timeout: 15000});

      await waitForMap({effect: 'points', filteredCount: 3});
      await page.locator('#category-summary').click();
      await page.locator('.category-option').filter({hasText: 'retail'}).click();
      await waitForMap({effect: 'points', filteredCount: 2});
      await page.locator('[data-effect-index="1"]').click();
      await waitForMap({effect: 'bubble', filteredCount: 2});
      await page.locator('button[data-theme="light"]').click();
      await waitForMap({effect: 'bubble', filteredCount: 2, theme: 'light'});
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  } finally {
    await rm(work, {recursive: true, force: true});
  }
});
