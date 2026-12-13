import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { checkMapEffects } from './map-rendering.mjs';
import { checkMountainPlayback } from './mountain-playback.mjs';

const require = createRequire(import.meta.url);
const repo = fileURLToPath(new URL('../', import.meta.url));
const maplibreScript = require.resolve('maplibre-gl');

function run(binary, args) {
  return execFileSync(binary, args, { cwd: repo, encoding: 'utf8', timeout: 30000 });
}

test(
  'the installed Skill generates map, globe and scene pages and runs map and story controls',
  { timeout: 90000 },
  async () => {
    const work = await mkdtemp(join(tmpdir(), 'mapdataflow-package-test-'));
    try {
      const packArgs = ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', work];
      const packOutput = process.env.npm_execpath
        ? run(process.execPath, [process.env.npm_execpath, ...packArgs])
        : run('npm', packArgs);
      const [pack] = JSON.parse(packOutput);
      const manifest = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
      const shipped = pack.files.map((file) => file.path).sort();
      const expected = shipped.filter(
        (path) => !['README.md', 'package.json', ...Object.values(manifest.bin)].includes(path)
      );
      assert.equal(
        shipped.some((path) => /^(?:examples|tests|work|reports|assets)\//.test(path)),
        false
      );
      const unpacked = join(work, 'unpacked');
      await mkdir(unpacked);
      run('tar', ['-xf', join(work, pack.filename), '-C', unpacked]);

      const skills = join(work, 'Skill 安装');
      const list = (path) =>
        run(process.execPath, [
          join(path, 'bin', 'geo-data-viz.mjs'),
          'install',
          '--dir',
          skills,
          '--dry-run',
        ])
          .trim()
          .split(/\r?\n/)
          .slice(1, -1);
      assert.deepEqual(list(repo), expected);
      assert.deepEqual(list(join(unpacked, 'package')), expected);
      run(process.execPath, [
        join(unpacked, 'package', 'bin', 'geo-data-viz.mjs'),
        'install',
        '--dir',
        skills,
      ]);
      const scripts = join(skills, 'geo-data-viz', 'scripts');
      for (const path of expected) {
        const installed = await readFile(join(skills, 'geo-data-viz', path));
        assert.deepEqual(installed, await readFile(join(repo, path)), path);
      }
      const components = join(skills, 'geo-data-viz', 'src');
      const {
        COMPONENTS,
        getCapabilities,
        map: maps,
      } = await import(pathToFileURL(join(components, 'index.mjs')));
      for (const symbol of [
        'createProviderMap',
        'createMapStyle',
        'createViz',
        'createVizSwitcher',
        'providerCrs',
        'projectMapData',
        'transformCoordinate',
        'mountGlLayer',
        'effectExplanation',
      ]) {
        assert.equal(typeof maps[symbol], 'function', symbol);
      }
      assert.equal(maps.providerCrs('amap', 'mainland'), 'gcj02');
      assert.equal(maps.providerCrs('baidu', 'overseas'), 'wgs84');
      assert.match(maps.effectExplanation({ effect: 'points', colorBy: 'category' }), /类别/);
      const catalog = await getCapabilities();
      assert.deepEqual(catalog.map.providers.amap.heatWeights, ['count']);
      assert.equal(COMPONENTS.map.points.name, 'PointsViz');
      assert.equal(COMPONENTS.globe.flight.name, 'FlightViz');
      assert.equal(COMPONENTS.scene.narrative.name, 'NarrativeViz');

      const examples = join(repo, 'examples', 'data');
      const spec = join(work, 'visual-spec.json');
      const buildPage = async (input, output, request, ...flags) => {
        await writeFile(spec, JSON.stringify(request));
        const result = JSON.parse(
          run('python3', [
            join(scripts, 'build_visual_html.py'),
            input,
            '--spec',
            spec,
            '--out',
            output,
            ...flags,
          ])
        );
        assert.equal(result.effects[0], request.effect);
        assert.ok((await readFile(output)).length);
        return result;
      };
      const globe = join(work, 'globe.html');
      const flights = await buildPage(join(examples, 'flights.json'), globe, {
        domain: 'globe',
        effect: 'flight',
        style: 'atlas-stars',
        labels: { mode: 'cities', cities: ['新加坡', '北京'], highlight: '新加坡' },
        title: 'Routes',
      });
      assert.equal(flights.provider, 'globe.gl');
      assert.equal(flights.style, 'atlas-stars');
      assert.ok(flights.count > 0);
      const html = await readFile(globe, 'utf8');
      const module = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
      assert.ok(module, 'missing inline globe script');
      assert.doesNotMatch(module, /^\s*(?:import\b|export\s+\*\s+from)/m);
      execFileSync(process.execPath, ['--input-type=module', '--check'], { input: module });

      const story = join(work, 'story.html');
      const storyInput = join(examples, 'story-timeline.json');
      const { events } = JSON.parse(await readFile(storyInput, 'utf8'));
      await buildPage(storyInput, story, { domain: 'scene', effect: 'story' });
      const basemap = join(work, 'basemap.json');
      await writeFile(basemap, JSON.stringify({ type: 'vector', styleUrl: 'https://example.org/test.json' }));
      const itinerary = join(work, 'itinerary.html');
      await buildPage(
        join(examples, 'travel-itinerary.json'),
        itinerary,
        { domain: 'scene', effect: 'itinerary', title: 'Selected stops' },
        '--basemap',
        basemap
      );
      assert.match(await readFile(itinerary, 'utf8'), /https:\/\/example\.org\/test\.json/);

      const scene = join(work, 'scene.json');
      const media = join(work, '本地 素材');
      await mkdir(media);
      await writeFile(join(media, 'city.png'), await readFile(join(repo, 'examples/assets/mapdataflow.png')));
      await writeFile(
        scene,
        JSON.stringify({
          schemaVersion: 1,
          metadata: { dataCrs: 'wgs84' },
          duration: 1,
          chapters: [
            { id: 'start', start: 0, end: 1, camera: { from: { center: [0, 0] } }, image: 'city.png' },
          ],
        })
      );
      const narrative = join(work, 'narrative.html');
      await buildPage(
        scene,
        narrative,
        { domain: 'scene', effect: 'narrative', theme: 'light' },
        '--media-root',
        media
      );
      const asset = (await readFile(narrative, 'utf8')).match(/narrative-assets\/[0-9a-f]{12}\.png/)?.[0];
      assert.ok(asset);
      assert.deepEqual(await readFile(join(work, asset)), await readFile(join(media, 'city.png')));

      const input = join(work, 'locations.csv');
      await writeFile(
        input,
        [
          'name,longitude,latitude,visits,type',
          'Cedar,103.82,1.34,120,retail',
          'Maple,103.84,1.35,80,retail',
          'Pine,103.88,1.38,95,service',
          'Invalid,999,1.32,40,service',
        ].join('\n') + '\n'
      );

      const profileDir = join(work, 'profile');
      const profile = JSON.parse(
        run('python3', [
          join(scripts, 'profile_geo.py'),
          input,
          '--crs',
          'wgs84',
          '--lng-field',
          'longitude',
          '--lat-field',
          'latitude',
          '--value-field',
          'visits',
          '--label-field',
          'name',
          '--category-field',
          'type',
          '--out-dir',
          profileDir,
        ])
      );
      assert.equal(profile.counts.validFeatures, 3);
      assert.equal(profile.counts.invalidRecords, 1);

      // Both independently deployable video templates must work from the installed package.
      const frame = 'src/runtime/shared/map-frame.mjs';
      for (const [template, composition, inputPath] of [
        ['geojson', 'GeoJSONComposition', join(profileDir, 'normalized.geojson')],
        ['scene', 'SceneComposition', join(repo, 'examples', 'specs', 'mountain-flyover.scene.json')],
      ]) {
        const entry = 'build_' + template + '_video.py';
        const folder = join(work, template + '-project');
        run('python3', [join(scripts, entry), inputPath, '--out-dir', folder]);
        const project = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
        const video = JSON.parse(await readFile(join(folder, 'video-manifest.json'), 'utf8'));
        const jsx = await readFile(join(folder, 'src/index.jsx'), 'utf8');
        assert.equal(video.template, template);
        assert.equal(video.engine, 'remotion');
        assert.equal(project.name, 'mapdataflow-' + template + '-video');
        assert.ok(jsx.includes('id="' + composition + '"'));
        assert.ok(jsx.includes("from './" + composition + ".jsx'"));
        const source = await readFile(join(folder, 'src', composition + '.jsx'), 'utf8');
        assert.ok(source.includes('export function ' + composition + '('));
        for (const command of ['render', 'still']) {
          assert.equal(project.scripts[command].split(' ')[3], composition);
        }
        for (const file of [frame, 'scripts/record-render.mjs', 'tsconfig.json']) {
          assert.ok((await readFile(join(folder, file))).length, file);
        }
        const scenePath = join(folder, 'src/runtime/scene/narrative.mjs');
        if (template === 'scene') {
          const module = await import(pathToFileURL(scenePath));
          assert.equal(typeof module.NarrativeViz, 'function');
          const plan = await import(pathToFileURL(join(folder, 'src/runtime/scene/plan.mjs')));
          const target = await import(pathToFileURL(join(folder, 'src/runtime/scene/target.mjs')));
          assert.equal(typeof plan.sampleScene, 'function');
          assert.equal(typeof target.createSceneTarget, 'function');
        } else {
          await assert.rejects(readFile(scenePath), { code: 'ENOENT' });
        }
      }

      const map = join(work, 'map.html');
      const points = join(profileDir, 'normalized.geojson');
      const result = await buildPage(points, map, {
        title: 'Store locations',
        description: 'Synthetic store locations and their visit counts.',
        effect: 'points',
        colorBy: 'category',
        unit: 'visits',
        alternatives: [{ effect: 'bubble' }, { effect: 'points', colorBy: 'category', pointRadius: 5 }],
      });
      assert.equal(result.provider, 'maplibre');
      assert.deepEqual(result.effects, ['points', 'bubble', 'points']);

      const { version } = JSON.parse(
        await readFile(join(dirname(maplibreScript), '..', 'package.json'), 'utf8')
      );
      assert.equal(result.sdkVersion, version, 'Update the test SDK together with the generator SDK');
      const sdkUrl = 'https://unpkg.com/maplibre-gl@' + version + '/dist/maplibre-gl';
      const browser = await chromium.launch({
        executablePath: process.env.MAPDATAFLOW_CHROMIUM_PATH,
        args: ['--use-gl=angle', '--use-angle=swiftshader'],
      });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route(sdkUrl + '.js', (route) =>
          route.fulfill({ path: maplibreScript, contentType: 'text/javascript' })
        );
        await page.route(sdkUrl + '.css', (route) =>
          route.fulfill({
            path: join(dirname(maplibreScript), 'maplibre-gl.css'),
            contentType: 'text/css',
          })
        );
        await page.route('https://tiles.openfreemap.org/styles/*', (route) =>
          route.fulfill({
            json: {
              version: 8,
              sources: {},
              layers: [
                {
                  id: 'background',
                  type: 'background',
                  paint: {
                    'background-color': route.request().url().endsWith('/dark') ? '#15212b' : '#f5f5f5',
                  },
                },
              ],
            },
          })
        );

        await page.goto(pathToFileURL(map).href);
        const waitForMap = (expected) =>
          page.waitForFunction(
            (wanted) => {
              const output = document.querySelector('#verification')?.textContent;
              if (!output || document.querySelector('#status')?.dataset.state !== 'rendered') return false;
              const proof = JSON.parse(output);
              return (
                proof.registered &&
                proof.tilesLoaded &&
                Object.entries(wanted).every(([key, value]) => proof[key] === value)
              );
            },
            expected,
            { timeout: 15000 }
          );

        await waitForMap({ effect: 'points', filteredCount: 3 });
        await page.locator('#category-summary').click();
        await page.locator('.category-option').filter({ hasText: 'retail' }).click();
        await waitForMap({ effect: 'points', filteredCount: 2 });
        await page.locator('[data-effect-index="1"]').click();
        await waitForMap({ effect: 'bubble', filteredCount: 2 });
        await page.locator('button[data-theme="light"]').click();
        await waitForMap({ effect: 'bubble', filteredCount: 2, theme: 'light' });

        const categoryTab = page.locator('[data-effect-index="2"]');
        assert.doesNotMatch(await categoryTab.textContent(), /undefined/);
        await categoryTab.click();
        await waitForMap({ effect: 'points', filteredCount: 2, theme: 'light' });

        // Exercise the separate effects bundle from the installed Skill in the same browser.
        const pulse = join(work, 'pulse.html');
        await buildPage(points, pulse, { effect: 'pulse', title: '位置' });
        await page.goto(pathToFileURL(pulse).href);
        await page.waitForFunction(() => document.querySelector('#pause')?.onclick != null, undefined, {
          timeout: 10000,
        });
        assert.equal(await page.locator('#status').textContent(), '');
        const pause = page.locator('#pause');
        const label = await pause.textContent();
        await pause.click();
        assert.notEqual(await pause.textContent(), label);
        await pause.click();
        assert.equal(await pause.textContent(), label);

        await checkMapEffects({ page, points, work, buildPage, waitForMap });
        await page.goto(pathToFileURL(story).href);
        const waitForChapter = (index) =>
          page.waitForFunction(
            (title) => document.querySelector('#event-title')?.textContent === title,
            events[index].title,
            { timeout: 15000 }
          );
        await waitForChapter(0);
        await page.locator('#next').click();
        await waitForChapter(1);
        await page.locator('#prev').click();
        await waitForChapter(0);
        // Serve only local fixtures through request interception, without opening a port.
        await page.route('https://gallery.test/**', (route) => {
          const file = new URL(route.request().url()).pathname;
          if (file === '/index.html') {
            return route.fulfill({
              contentType: 'text/html',
              body: '<iframe width="1024" height="740" src="maps/housing.html"></iframe>',
            });
          }
          if (file === '/data/highways.json') {
            // Keep the real historical CSV. Put one synthetic road across the initial camera center.
            return route.fulfill({
              json: {
                type: 'FeatureCollection',
                features: [
                  {
                    type: 'Feature',
                    properties: { state: 'AL', type: 'I', id: '65', name: 'Test road', length: 100 },
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [-101, 38],
                        [-95, 38],
                      ],
                    },
                  },
                ],
              },
            });
          }
          if (
            [
              '/maps/housing.html',
              '/maps/highways.html',
              '/css/demo-panels.css',
              '/css/map-demo.css',
              '/js/demo-frame.js',
              '/js/map-demo.js',
              '/js/basemap-picker.js',
              '/js/map-components.js',
              '/data/accidents.csv',
            ].includes(file)
          ) {
            return route.fulfill({ path: join(repo, 'examples', file.slice(1)) });
          }
          return route.abort();
        });
        await page.goto('https://gallery.test/index.html');
        const housing = page.frameLocator('iframe');
        await housing
          .locator('#status[data-state="rendered"]')
          .waitFor({ state: 'attached', timeout: 15000 });
        const toggle = housing.locator('#panel-toggle');
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await page.goto('https://gallery.test/maps/highways.html');
        const year = page.getByRole('combobox', { name: '统计年份' });
        await year.waitFor({ timeout: 10000 });
        assert.deepEqual(
          await year.locator('option').evaluateAll((items) => items.map((item) => item.value)),
          ['1990', '1995', '2000', '2005', '2010', '2015']
        );
        assert.equal(await year.inputValue(), '2015');
        await page.waitForFunction(() => document.getElementById('count').textContent === '1', undefined, {
          timeout: 10000,
        });
        await page.locator('[data-mode="指标线宽"]').click();
        for (const [date, deaths] of [
          ['2015', 37],
          ['1990', 44],
        ]) {
          await year.selectOption(date);
          // The GeoJSON source is transferred to a worker after each year change.
          const canvas = page.locator('#map canvas.maplibregl-canvas');
          const details = page.locator('#detail');
          const deadline = Date.now() + 5000;
          let info;
          do {
            await canvas.click({ timeout: 3000 });
            info = await details.textContent();
          } while (!info.includes('year: ' + date) && Date.now() < deadline);
          assert.ok(info.includes('year: ' + date), info);
          assert.ok(info.includes('fatalities: ' + deaths), info);
          assert.ok(info.includes('value: ' + deaths * 10), info);
        }
        await checkMountainPlayback(browser, repo);
        const hosts = {
          google: 'maps.googleapis.com',
          amap: 'webapi.amap.com',
          baidu: 'api.map.baidu.com',
          tencent: 'map.qq.com',
        };
        const requests = [];
        await page.route('https://**/*', (route) => {
          const url = new URL(route.request().url());
          requests.push(url.hostname);
          const callback = url.searchParams.get('callback');
          if (!Object.values(hosts).includes(url.hostname) || !callback) return route.abort();
          return route.fulfill({
            contentType: 'text/javascript',
            body: '(' + mockBrowserSDK.toString() + ')(' + JSON.stringify(callback) + ')',
          });
        });
        for (const [provider, host] of Object.entries(hosts)) {
          const target = join(work, provider + '.html');
          const native = await buildPage(points, target, {
            domain: 'map',
            title: 'Store locations',
            description: 'Synthetic points',
            effect: 'points',
            provider,
          });
          assert.equal(native.verification, 'pending-key');
          requests.length = 0;
          await page.goto(pathToFileURL(target).href);
          await page.locator('#key').waitFor({ state: 'visible', timeout: 4000 });
          assert.deepEqual(requests, [], 'no SDK should be requested before configuration');
          await page.fill('#key', 'synthetic');
          if (provider !== 'google') await page.selectOption('#region', 'overseas');
          await page.locator('button[type=submit]').click();
          await page.waitForSelector('#status[data-state=mounted]', { state: 'attached', timeout: 5000 });
          assert.deepEqual(requests, [host]);
          await page.waitForFunction(
            () => document.querySelector('#detail').textContent.includes('Cedar'),
            undefined,
            { timeout: 3000 }
          );
        }
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
);

// Intercept only the browser SDK bootstrap. The installed page owns its form, renderer, and pick flow.
function mockBrowserSDK(callback) {
  class Shape {
    on(event, fn) {
      if (event === 'click' && !window.picked) {
        window.picked = true;
        setTimeout(() => fn({ geometry: { id: '0' } }), 0);
      }
      if (['complete', 'idle', 'tilesloaded'].includes(event)) setTimeout(fn, 0);
    }
    addEventListener(...args) {
      this.on(...args);
    }
    addListener(...args) {
      this.on(...args);
      return { remove() {} };
    }
    addOverlay() {}
    centerAndZoom() {}
    enableScrollWheelZoom() {}
    add() {}
    setMap() {}
    off() {}
    removeEventListener() {}
    removeOverlay() {}
    remove() {}
  }
  class Data extends Shape {
    addGeoJson(data) {
      this.rows = data.features.map((row) => ({ getId: () => row.id }));
    }
    setStyle(style) {
      this.rows.forEach(style);
    }
    addListener(event, fn) {
      setTimeout(() => fn({ feature: this.rows[0] }), 0);
      return { remove() {} };
    }
  }
  globalThis.google = {
    maps: { Map: Shape, Data, SymbolPath: { CIRCLE: 0 }, event: { clearInstanceListeners() {} } },
  };
  globalThis.AMap = { Map: Shape, LngLat: Shape, CircleMarker: Shape };
  globalThis.BMapGL = { Map: Shape, Marker: Shape, Size: Shape, Icon: Shape, Point: Shape };
  globalThis.TMap = { Map: Shape, LatLng: Shape, MarkerStyle: Shape, MultiMarker: Shape };
  globalThis[callback]();
}
