import assert from 'node:assert/strict';
import { join } from 'node:path';

// Exercise the real generated HTML and its separate playback module. No WebGL
// terrain service or tiles are needed to check the gallery's camera lifecycle.
export async function checkMountainPlayback(browser, repo) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const site = 'https://gallery.test/';
  const files = new Map([
    ['maps/mountain-flyover.html', 'text/html; charset=utf-8'],
    ['js/demo-frame.js', 'text/javascript'],
    ['css/demo-panels.css', 'text/css'],
    ['js/mountain-playback.mjs', 'text/javascript'],
    ['assets/mountain-poster.jpg', 'image/jpeg'],
  ]);
  await page.route('**/*', (route) => {
    const url = route.request().url();
    const file = url.slice(site.length);
    if (url.startsWith(site) && files.has(file)) {
      return route.fulfill({ path: join(repo, 'examples', file), contentType: files.get(file) });
    }
    if (url.endsWith('maplibre-gl.js')) {
      return route.fulfill({ contentType: 'text/javascript', body: '(' + installTestMap.toString() + ')()' });
    }
    return route.abort();
  });
  try {
    await page.goto(site + 'maps/mountain-flyover.html');
    await page.waitForFunction(
      () => document.body.dataset.sceneReady || document.body.dataset.sceneError,
      undefined,
      { timeout: 7000 }
    );
    const read = () =>
      page.evaluate(() => ({
        phase: document.body.dataset.mountainPhase,
        status: document.getElementById('status').textContent,
        zoom: window.sceneTarget?.map.camera.zoom,
        chapters: window.sceneViz?.data.chapters.length,
        samples: document.body.dataset.mountainWarmSamples,
        time: window.sceneViz?.time,
      }));
    const overview = await read();
    assert.equal(overview.phase, 'overview', overview.status);
    assert.equal(overview.zoom, 11.3);
    assert.equal(overview.chapters, 1);
    assert.equal(await page.locator('#mountain-poster').count(), 0);
    await page.locator('#play').click();
    await page.waitForFunction(() => window.sceneViz?.playing && window.sceneViz.time > 0, undefined, {
      timeout: 5000,
    });
    const active = await read();
    assert.equal(active.chapters, 4);
    assert.equal(active.samples, '9');
    await page.locator('#play').click();
    assert.equal(await page.evaluate(() => window.sceneViz.playing), false);
    await page.locator('#progress').evaluate((el) => {
      el.value = '500';
      el.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(() => document.body.dataset.mountainPhase === 'paused', undefined, {
      timeout: 3000,
    });
    const paused = await read();
    assert.equal(paused.time, 12);
    assert.equal(paused.status, '');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

function installTestMap() {
  class TestMap {
    sources = {};
    layers = {};
    listeners = new Map();
    constructor(options) {
      this.camera = options;
    }
    getCanvas() {
      return { width: 1280, height: 720 };
    }
    isStyleLoaded() {
      return true;
    }
    getStyle() {
      return { layers: Object.values(this.layers), sources: this.sources };
    }
    getSource(id) {
      return this.sources[id];
    }
    addSource(id, spec) {
      this.sources[id] = {
        ...spec,
        setData(data) {
          this.data = data;
        },
      };
    }
    removeSource(id) {
      delete this.sources[id];
    }
    addLayer(layer) {
      this.layers[layer.id] = layer;
    }
    getLayer(id) {
      return this.layers[id];
    }
    removeLayer(id) {
      delete this.layers[id];
    }
    setFilter() {}
    setTerrain(terrain) {
      this.terrain = terrain;
    }
    getTerrain() {
      return this.terrain;
    }
    jumpTo(camera) {
      this.camera = camera;
    }
    on(event, fn) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(fn);
    }
    off(event, fn) {
      this.listeners.get(event)?.delete(fn);
    }
    triggerRepaint() {
      queueMicrotask(() => this.listeners.get('idle')?.forEach((fn) => fn()));
    }
    remove() {
      this.listeners.clear();
    }
  }
  globalThis.maplibregl = { Map: TestMap };
}
