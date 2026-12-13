import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Exercise real MapLibre and WebGL in the installed Skill without a server or live tile requests.
export async function checkMapEffects({ page, points, work, buildPage, waitForMap }) {
  const fixture = JSON.parse(await readFile(points, 'utf8'));
  const source = join(work, 'measured.geojson');
  const basemap = { style: 'solid', backgroundColor: '#09152A' };
  const requests = [];
  const trackTile = (request) => {
    if (request.url().startsWith('https://tiles.openfreemap.org/')) requests.push(request.url());
  };
  page.on('request', trackTile);
  for (const [i, row] of fixture.features.entries()) {
    row.properties.hour = i < 2 ? '08' : '20';
    row.properties.entity = 'test';
    row.properties.at = 1000 + i * 4000;
  }
  await writeFile(source, JSON.stringify(fixture));
  let serial = 0;
  const open = async (effect, spec, input = source) => {
    const target = join(work, `map-${effect}-${++serial}.html`);
    await buildPage(input, target, {
      effect,
      basemap,
      title: effect,
      description: 'Local example',
      unit: 'visits',
      ...spec,
    });
    await page.goto(pathToFileURL(target).href);
    if (effect !== 'points') {
      await page.waitForFunction(
        () => document.body.dataset.state === 'ready' || document.body.dataset.state === 'error',
        undefined,
        { timeout: 10000 }
      );
      assert.equal(
        await page.locator('body').getAttribute('data-state'),
        'ready',
        effect + ': ' + (await page.locator('#status').textContent())
      );
    }
  };
  await open('points', {
    snapshotField: 'hour',
    sizeBy: 'value',
    pointRadius: 10,
    pointShape: 'diamond',
    strokeWidth: 2,
    strokeColor: '#ffffff',
    alternatives: [{ effect: 'points', pointShape: 'square' }],
  });
  await waitForMap({ effect: 'points', filteredCount: 2, snapshot: '08' });
  assert.doesNotMatch(await page.locator('#stats').innerText(), /全部 3/);
  await page.selectOption('#snapshot', '20');
  await waitForMap({ effect: 'points', filteredCount: 1, snapshot: '20' });
  await page.locator('[data-effect-index="1"]').click();
  await page.locator('button[data-theme="light"]').click();
  await waitForMap({ effect: 'points', filteredCount: 1, snapshot: '20', theme: 'light' });
  const proof = JSON.parse(await page.locator('#verification').textContent());
  assert.deepEqual(proof.style.sources, {});
  assert.equal(proof.style.layers[0].paint['background-color'], '#09152A');
  await open('track', { timeField: 'at', trackField: 'entity' });
  await page.locator('input[type=range]').evaluate((element) => {
    element.value = '500';
    element.dispatchEvent(new Event('input'));
  });
  assert.match(await page.locator('#time').textContent(), /00:00:05Z/);
  assert.match(await page.locator('#pause').textContent(), /播放/);
  for (const effect of ['hexagon', 'grid']) {
    await open(effect, { scale: 'sqrt', mode: '3d', introDuration: 0 });
    await page.locator('#mode').click();
    assert.match(await page.locator('#mode').textContent(), /3D/);
    await page.selectOption('#cell-size', '1000');
    assert.equal(await page.locator('#cell-size').inputValue(), '1000');
    assert.match(await page.locator('#legend').textContent(), /平方根/);
  }
  await open('column', { sides: 6, scale: 'log', radiusMeters: 90, introDuration: 0 });
  await open('heat-surface', { weight: 'count', resolution: 64, radiusMeters: 1400, introDuration: 0 });
  await page.waitForFunction(() => document.querySelector('#map canvas')?.width > 0);
  assert.match(await page.locator('#legend').textContent(), /相对强度/);
  const road = join(work, 'route.geojson');
  await writeFile(
    road,
    JSON.stringify({
      ...fixture,
      features: [
        {
          type: 'Feature',
          id: 'route',
          properties: {},
          geometry: { type: 'LineString', coordinates: fixture.features.map((f) => f.geometry.coordinates) },
        },
      ],
    })
  );
  await open('flow', { duration: 2400, trailLength: 0.45 }, road);
  await page.locator('#pause').click();
  assert.match(await page.locator('#pause').textContent(), /播放/);
  page.off('request', trackTile);
  assert.deepEqual(requests, []);

  // Run the installed pages with synthetic water and imagery tiles, never with public services in CI.
  await checkMapPresets({ page, open, waitForMap });
}

// Switch presets on one live GL map. Keep a separate data source on top to catch
// accidental setStyle(), layer replacement and camera resets during slider edits.
async function checkDotEdits(page) {
  const code = await readFile(new URL('../examples/js/map-components.js', import.meta.url), 'utf8');
  const actual = await page.evaluate(async (code) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const { createMapStyle, applyBasemap } = await import(url);
    URL.revokeObjectURL(url);
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:360px;height:240px';
    const config = { style: 'dots' };
    const map = new window.maplibregl.Map({
      container: host,
      style: createMapStyle(config),
      center: [12, 42],
      zoom: 4,
    });
    const control = applyBasemap(map, config);
    try {
      await control.ready;
      map.addSource('cities', { type: 'geojson', data: { type: 'Point', coordinates: [12, 42] } });
      map.addLayer({ id: 'cities', type: 'circle', source: 'cities' });
      await map.once('idle');
      const source = map.getSource('geo-basemap-dots'),
        data = map.getSource('cities');
      const rows = [];
      for (const [preset, shape] of [
        ['pixel', 'square'],
        ['white', 'diamond'],
        ['glow', 'hexagon'],
      ]) {
        control.setDots({ preset, shape, spacing: 7 });
        control.setDots({ size: 4 });
        await map.once('idle');
        const dots = control.inspect().dots;
        if (source !== map.getSource('geo-basemap-dots') || !source.getCanvas().width)
          throw Error('Dot editing replaced or cleared the map canvas');
        if (data !== map.getSource('cities') || !map.getLayer('cities'))
          throw Error('Dot editing replaced the overlaid data');
        if (map.getZoom() !== 4 || Math.abs(map.getCenter().lng - 12) > 1e-6)
          throw Error('Dot editing moved the map');
        rows.push([dots.preset, dots.shape, dots.size, dots.spacing]);
      }
      return rows;
    } finally {
      control.destroy();
      map.remove();
      host.remove();
    }
  }, code);
  assert.deepEqual(actual, [
    ['pixel', 'square', 4, 7],
    ['white', 'diamond', 4, 7],
    ['glow', 'hexagon', 4, 7],
  ]);
}

async function checkMapPresets({ page, open, waitForMap }) {
  const viewport = page.viewportSize();
  const tile = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1f5976';
    ctx.fillRect(0, 0, 256, 256);
    return canvas.toDataURL().split(',')[1];
  });
  const satellite = 'https://tiles.maps.eox.at/**',
    planet = 'https://tiles.openfreemap.org/planet';
  const water = 'https://textures.test/**';
  const seen = [];
  const raster = async (route) => {
    seen.push(route.request().url());
    if (seen.length === 1)
      return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from('broken tile') });
    // Hold back the retried image until the renderer has drawn other tiles.
    if (seen[0] === route.request().url()) await new Promise((done) => setTimeout(done, 180));
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(tile, 'base64') });
  };
  const tilejson = (route) =>
    route.fulfill({
      json: {
        tilejson: '3.0.0',
        tiles: ['https://textures.test/{z}/{x}/{y}.pbf'],
        minzoom: 0,
        maxzoom: 12,
        vector_layers: [
          { id: 'water', fields: {} },
          { id: 'waterway', fields: {} },
        ],
      },
    });
  const vector = (route) => route.fulfill({ status: 204 });
  const failed = (route) => route.fulfill({ status: 503 });
  const proof = () => page.locator('#verification').textContent().then(JSON.parse);
  await page.route(satellite, raster);
  await page.route(planet, tilejson);
  await page.route(water, vector);
  try {
    await page.setViewportSize({ width: 960, height: 640 });
    for (const style of ['satellite', 'dots']) {
      await open('points', { basemap: { style } });
      await waitForMap({ effect: 'points', filteredCount: 3, basemap: style });
      const entry = await proof();
      assert.equal(entry.basemapState.style, style);
      assert.equal(entry.basemapState.imagery, style === 'satellite');
      assert.equal(entry.basemapState.registered, true);
      if (style === 'satellite') {
        assert.equal(
          seen.filter((url) => url === seen[0]).length,
          2,
          'Only the corrupt satellite tile should be retried once'
        );
        assert.ok(seen.every((url) => url.includes('/s2cloudless_3857/default/g/')));
        assert.match(await page.locator('.maplibregl-ctrl-attrib').innerText(), /EOxCloudless.*2016/);
      } else {
        assert.equal(entry.basemapState.dots.preset, 'classic');
        assert.equal(entry.style.layers[1]['source-layer'], 'water');
        assert.equal(entry.style.layers[0].paint['background-color'], entry.basemapState.dots.landColor);
      }
      await page.locator('button[data-theme="light"]').click();
      await waitForMap({ effect: 'points', theme: 'light', basemap: style });
      assert.deepEqual((await proof()).style, entry.style);
    }
    await checkDotEdits(page);
    await open('pulse', { basemap: { style: 'dots', dots: { preset: 'glow' } } });
    await page.route(satellite, failed);
    await open('points', { basemap: { style: 'satellite' } });
    await page.waitForFunction(
      () =>
        document.querySelector('#verification')?.textContent &&
        document.querySelector('#status').dataset.state === 'resource-error',
      undefined,
      { timeout: 10000 }
    );
    assert.equal(await page.locator('#retry').isVisible(), true);
  } finally {
    await page.unroute(satellite, failed);
    await page.unroute(satellite, raster);
    await page.unroute(planet, tilejson);
    await page.unroute(water, vector);
    await page.setViewportSize(viewport);
  }
}
