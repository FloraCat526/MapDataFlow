import assert from 'node:assert/strict';
import test from 'node:test';
import { mountNativeLayer } from '../src/map/layers/native.mjs';
import { createProviderMap } from '../src/providers/create-map.mjs';

const points = {
  type: 'FeatureCollection',
  metadata: { dataCrs: 'wgs84' },
  features: ['one', 'two'].map((id, index) => ({
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [103 + index, 1] },
    properties: { __viz: { value: index, category: id } },
  })),
};

test('Google data features keep zero, colors and pick identity across filters', async () => {
  let overlay;
  class Data {
    constructor() {
      overlay = this;
    }
    setMap(map) {
      this.map = map;
    }
    addGeoJson(value) {
      this.rows = value.features.map((f) => ({ getId: () => f.id }));
    }
    addListener(event, handler) {
      this[event] = handler;
      return { remove: () => delete this[event] };
    }
    setStyle(style) {
      this.style = style;
    }
  }
  const picks = [];
  const layer = mountNativeLayer({
    provider: 'google',
    SDK: { Data, SymbolPath: { CIRCLE: 0 } },
    map: {},
    data: points,
    spec: { effect: 'points', colorBy: 'value', pointRadius: 7, unit: 'visits' },
    onPick: (event) => picks.push(event),
  });
  assert.equal(await layer.ready, true);
  const [first, second] = overlay.rows;
  const color = overlay.style(first).icon.fillColor;
  assert.equal(overlay.style(first).icon.scale, 7);
  assert.notEqual(color, overlay.style(second).icon.fillColor);
  assert.equal(
    layer.setFilter((f) => f.id === 'one'),
    1
  );
  assert.equal(overlay.style(first).icon.fillColor, color);
  assert.equal(overlay.style(second).visible, false);
  overlay.click({ feature: second });
  overlay.click({ feature: first });
  assert.equal(picks.length, 1);
  assert.equal(picks[0].items[0], points.features[0]);
  layer.destroy();
  assert.equal(overlay.map, null);
  assert.equal(overlay.click, undefined);
  const scaled = mountNativeLayer({
    provider: 'google',
    SDK: { Data, SymbolPath: { CIRCLE: 0 } },
    map: {},
    data: {
      ...points,
      features: points.features.map((f, i) => ({ ...f, properties: { __viz: { value: i ? 100 : 25 } } })),
    },
    spec: { effect: 'bubble', maxRadius: 24 },
  });
  assert.deepEqual(
    overlay.rows.map((row) => overlay.style(row).icon.scale),
    [12, 24]
  );
  scaled.setFilter((f) => f.id === 'one');
  assert.equal(overlay.style(overlay.rows[0]).icon.scale, 12);
  assert.equal(scaled.legend.maximum, 100);
  scaled.destroy();
});

test('Tencent polygons use lat/lng, keep inner rings and map multipart picks to one record', () => {
  const ring = [
    [103, 1],
    [104, 1],
    [104, 2],
    [103, 1],
  ];
  const hole = [
    [103.4, 1.1],
    [103.8, 1.1],
    [103.8, 1.2],
    [103.4, 1.1],
  ];
  const data = {
    ...points,
    features: [
      {
        ...points.features[0],
        geometry: {
          type: 'MultiPolygon',
          coordinates: [[ring, hole], [ring]],
        },
      },
    ],
  };
  let overlay, picked;
  const SDK = {
    LatLng: class {
      constructor(lat, lng) {
        Object.assign(this, { lat, lng });
      }
    },
    PolygonStyle: class {},
    MultiPolygon: class {
      constructor(options) {
        overlay = this;
        Object.assign(this, options);
      }
      setMap(map) {
        this.map = map;
      }
      on(event, fn) {
        this[event] = fn;
      }
      off(event) {
        delete this[event];
      }
      setGeometries(geometries) {
        this.geometries = geometries;
      }
    },
  };
  const layer = mountNativeLayer({
    provider: 'tencent',
    SDK,
    map: {},
    data,
    spec: { effect: 'fill', colorBy: 'constant' },
    onPick: (e) => {
      picked = e.items[0];
    },
  });
  const [first, second] = overlay.geometries;
  assert.equal(first.paths.length, 2);
  assert.equal(first.paths[0][0].lat, 1);
  assert.equal(first.paths[0][0].lng, 103);
  overlay.click({ geometry: second });
  assert.equal(picked, data.features[0]);
  assert.equal(
    layer.setFilter(() => false),
    0
  );
  assert.deepEqual(overlay.geometries, []);
  assert.equal(
    layer.setFilter(() => true),
    1
  );
  assert.equal(overlay.geometries.length, 2);
  layer.destroy();
  assert.equal(overlay.map, null);
  assert.equal(overlay.click, undefined);
});

test('Baidu and AMap line overlays clean up a partial mount and hide vendor errors', () => {
  const data = {
    ...points,
    features: points.features.map((f) => ({
      ...f,
      geometry: {
        type: 'LineString',
        coordinates: [
          [103, 1],
          [104, 2],
        ],
      },
    })),
  };
  let active = 0;
  class Polyline {
    constructor() {
      if (active) throw Error('mock key in SDK error');
    }
    addEventListener() {}
    removeEventListener() {}
    on() {}
    off() {}
  }
  const map = {
    add() {
      active++;
    },
    remove() {
      active--;
    },
    addOverlay() {
      active++;
    },
    removeOverlay() {
      active--;
    },
  };
  const SDK = { Point: class {}, LngLat: class {}, Polyline };
  for (const provider of ['baidu', 'amap']) {
    assert.throws(() => mountNativeLayer({ provider, SDK, map, data, spec: { effect: 'line' } }), {
      message: 'Provider layer creation failed. Check SDK compatibility and geometry.',
    });
    assert.equal(active, 0);
  }
});

test('heat is count-only, delegates to the official extension and disposes its view', () => {
  let removed = false;
  const extension = {
    View: class {
      addLayer() {}
      destroy() {
        removed = true;
      }
    },
    HeatmapLayer: class {
      setData() {}
      setOptions() {}
    },
  };
  const options = { provider: 'baidu', SDK: {}, map: {}, extension, data: points };
  const spec = { effect: 'heatmap', weight: 'count' };
  assert.throws(() => mountNativeLayer({ ...options, spec: { ...spec, weight: 'value' } }), /count only/);
  assert.throws(() => mountNativeLayer({ ...options, spec, provider: 'google' }), /Unsupported heatmap/);
  const layer = mountNativeLayer({ ...options, spec });
  assert.equal(layer.inspect().rendererOwner, 'provider-official-extension');
  assert.equal(
    layer.setFilter((f) => f.id === 'two'),
    1
  );
  layer.destroy();
  assert.ok(removed);
});

test('browser creation binds one SDK key, fits coordinates and cleans the host on failure', async (t) => {
  const urls = [];
  const host = {
    children: new Set(),
    appendChild(node) {
      this.children.add(node);
    },
  };
  globalThis.document = {
    createElement: () => ({
      style: {},
      remove() {
        host.children.delete(this);
      },
    }),
    head: {
      appendChild(script) {
        const url = new URL(script.src);
        urls.push(url);
        globalThis.AMap = {
          LngLat: class {
            constructor(x, y) {
              Object.assign(this, { x, y });
            }
          },
          Map: class {
            constructor(container, options) {
              this.options = options;
            }
            on(event, callback) {
              if (event === 'complete') queueMicrotask(callback);
            }
            setZoomAndCenter(zoom, center) {
              Object.assign(this.options, { zoom, center });
            }
            getCenter() {
              return this.options.center;
            }
            getZoom() {
              return this.options.zoom;
            }
            lngLatToContainer(point) {
              return point;
            }
            off() {}
            destroy() {
              this.dead = true;
            }
          },
        };
        globalThis[url.searchParams.get('callback')]();
      },
    },
  };
  t.after(() => {
    delete globalThis.AMap;
    delete globalThis.document;
    delete globalThis._AMapSecurityConfig;
    for (const url of urls) delete globalThis[url.searchParams.get('callback')];
  });
  const config = {
    key: 'fake-test-key',
    showOversea: true,
    serviceHost: 'https://example.test/_AMapService',
  };
  const options = { provider: 'amap', config, data: points, region: 'overseas', effect: 'points' };
  const handle = await createProviderMap(host, options);
  assert.equal(urls[0].hostname, 'webapi.amap.com');
  assert.equal(handle.map.options.showOversea, true);
  for (const override of [{}, { showOversea: false }]) {
    const other = await createProviderMap(host, {
      ...options,
      config: {
        key: config.key,
        serviceHost: config.serviceHost,
        ...override,
      },
    });
    assert.equal(other.map.options.showOversea, false);
    assert.deepEqual(other.getView(), handle.getView());
    other.destroy();
  }
  assert.ok(Math.abs(handle.map.options.center[0] - 103.5) < 1e-9);
  assert.ok(Math.abs(handle.map.options.center[1] - 1) < 1e-9);
  assert.equal(globalThis._AMapSecurityConfig.serviceHost, config.serviceHost);
  assert.equal(handle.dataCrs, 'wgs84');
  assert.deepEqual(handle.projected.features, points.features);
  const camera = { center: [102, 3], zoom: 7 };
  handle.setView(camera);
  assert.deepEqual(handle.getView(), camera);
  assert.deepEqual(handle.project(camera.center), { x: 102, y: 3 });
  const domestic = await createProviderMap(host, {
    ...options,
    region: 'mainland',
    data: {
      ...points,
      features: [{ ...points.features[0], geometry: { type: 'Point', coordinates: [116.4, 39.9] } }],
    },
  });
  assert.equal(domestic.dataCrs, 'gcj02');
  const x = domestic.projected.features[0].geometry.coordinates[0];
  assert.notEqual(x, 116.4);
  assert.ok(Math.abs(domestic.map.options.center[0] - x) < 1e-7);
  domestic.destroy();
  await assert.rejects(createProviderMap(host, { ...options, config: { key: 'other' } }), /Map unavailable/);
  assert.equal(urls.length, 1);
  assert.equal(host.children.size, 1);
  handle.destroy();
  assert.ok(handle.map.dead);
  assert.equal(host.children.size, 0);
});

test('the public facade keeps original features when AMap data is projected and remounted', async () => {
  const { createViz } = await import('../src/map/index.mjs');
  const mounted = new Set();
  const map = { add: (shape) => mounted.add(shape), remove: (shape) => mounted.delete(shape) };
  const SDK = {
    LngLat: class {
      constructor(lng, lat) {
        Object.assign(this, { lng, lat });
      }
    },
    CircleMarker: class {
      constructor(options) {
        Object.assign(this, options);
      }
      on(event, fn) {
        this[event] = fn;
      }
      off(event) {
        delete this[event];
      }
      hide() {
        this.hidden = true;
      }
      show() {
        this.hidden = false;
      }
    },
  };
  const data = {
    ...points,
    features: points.features.map((feature, i) => ({
      ...feature,
      geometry: { type: 'Point', coordinates: [116.35 + i * 0.1, 39.92] },
    })),
  };
  const original = structuredClone(data);
  let picked;
  const errors = [];
  const layer = createViz(map, {
    provider: 'amap',
    region: 'mainland',
    SDK,
    data,
    onError: (error) => errors.push(error),
    effect: 'points',
    spec: { colorBy: 'category' },
    onPick: (event) => {
      picked = event.items[0];
    },
  });
  await layer.ready;
  const [first, second] = [...mounted];
  assert.notEqual(first.center.lng, original.features[0].geometry.coordinates[0]);
  assert.notEqual(first.fillColor, second.fillColor);
  assert.equal(
    layer.setFilter((f) => f === data.features[0]),
    1
  );
  assert.ok(second.hidden);
  first.click();
  assert.equal(picked, data.features[0]);
  await layer.setTheme('light');
  await layer.setData(data);
  assert.equal(mounted.size, 2);
  assert.equal(first.click, undefined);
  assert.deepEqual(data, original);
  assert.equal([...mounted][0].center.lng, first.center.lng);
  assert.ok([...mounted][1].hidden);
  assert.equal(layer.setFilter(), 2);
  assert.ok(![...mounted][1].hidden);
  const [a, b] = mounted;
  b.hide = () => {
    throw Error('SDK operation failed with private details');
  };
  assert.throws(() => layer.setFilter(() => false), /Provider filter update failed/);
  assert.equal(a.hidden, false);
  assert.equal(b.hidden, false);
  assert.equal(layer.inspect().count, 2);
  await layer.setTheme('dark');
  assert.equal(layer.inspect().count, 2);
  const [, bad] = mounted;
  bad.hide = bad.show = b.hide;
  assert.throws(() => layer.setFilter(() => false), /Provider filter update failed/);
  assert.equal(errors.length, 2);
  assert.equal(layer.inspect().destroyed, true);
  assert.equal(mounted.size, 0);
  assert.throws(() => layer.setTheme('light'), /destroyed/);
  layer.destroy();
  assert.equal(mounted.size, 0);
});

test('map host validates region and browser credentials before SDK requests', async (t) => {
  let requests = 0;
  globalThis.document = {
    createElement: () => ({ style: {}, remove() {} }),
    head: {
      appendChild() {
        requests++;
      },
    },
  };
  t.after(() => {
    delete globalThis.document;
  });
  const host = { appendChild() {} };
  for (const options of [
    { provider: 'baidu', config: { key: 'browser' } },
    { provider: 'tencent', region: 'mainland', config: { region: 'overseas' } },
    { provider: 'mapbox', config: { token: 'sk.secret' } },
    { provider: 'mapbox', config: { key: 'pk.other' } },
    { provider: 'maplibre', config: { sdkUrl: 'javascript:alert(1)' } },
    { provider: 'amap', region: 'mainland', config: { key: 'browser', securityJsCode: 'unavailable' } },
  ])
    await assert.rejects(createProviderMap(host, options));
  assert.equal(requests, 0);
});

test('the public map host owns GL and native cameras, projections, listeners and disposal', async (t) => {
  const { createProviderMap: create } = await import('../src/map/index.mjs');
  const globals = {
    maplibre: 'maplibregl',
    mapbox: 'mapboxgl',
    baidu: 'BMapGL',
    google: 'google',
    tencent: 'TMap',
  };
  const requests = [];
  const host = {
    nodes: new Set(),
    appendChild(node) {
      this.nodes.add(node);
    },
  };
  let provider,
    detached = 0;
  class Point {
    constructor(lng, lat) {
      Object.assign(this, { lng, lat });
    }
  }
  const pixel = (point) => ({ x: point.lng, y: point.lat });
  class BrowserMap {
    events = new Map();
    sources = new Map();
    isStyleLoaded() {
      return true;
    }
    getStyle() {
      return this.options.style;
    }
    getLayer(id) {
      return this.options.style.layers.find((layer) => layer.id === id);
    }
    setPaintProperty(id, key, value) {
      this.getLayer(id).paint[key] = value;
    }
    getBounds() {
      return { getWest: () => -5, getNorth: () => 5, getEast: () => 5, getSouth: () => -5 };
    }
    querySourceFeatures(id, options) {
      assert.equal(id, 'streets');
      assert.equal(options.sourceLayer, 'water');
      return [];
    }
    addLayer(layer) {
      assert.equal(layer.type, 'raster');
      this.options.style.layers.push(layer);
    }
    removeLayer(id) {
      this.options.style.layers = this.options.style.layers.filter((layer) => layer.id !== id);
    }
    addSource(id, source) {
      assert.equal(source.type, 'canvas');
      assert.equal(source.animate, false);
      this.sources.set(id, {
        ...source,
        play() {
          this.playing = true;
        },
        pause() {
          this.playing = false;
        },
        setCoordinates(value) {
          this.coordinates = value;
        },
      });
    }
    getSource(id) {
      return this.sources.get(id);
    }
    removeSource(id) {
      this.sources.delete(id);
    }
    triggerRepaint() {}
    isMoving() {
      return false;
    }
    isSourceLoaded() {
      return true;
    }
    constructor(container, options = container) {
      this.options = options;
    }
    getCenter() {
      return this.options.center;
    }
    getZoom() {
      return this.options.zoom;
    }
    setCenter(center) {
      this.options.center = center;
    }
    setZoom(zoom) {
      this.options.zoom = zoom;
    }
    jumpTo(camera) {
      Object.assign(this.options, camera);
    }
    project([x, y]) {
      return { x, y };
    }
    pointToPixel = pixel;
    projectToContainer = pixel;
    centerAndZoom(center, zoom) {
      this.jumpTo({ center, zoom });
    }
    enableScrollWheelZoom() {}
    setMapStyleV2(style) {
      this.style = style;
    }
    resize() {
      this.resized = true;
    }
    on(name, fn) {
      this.events.set(name, fn);
      if (['load', 'idle', 'tilesloaded'].includes(name)) queueMicrotask(fn);
    }
    off(name) {
      this.events.delete(name);
    }
    addListener(name, fn) {
      this.on(name, fn);
      return { remove: () => this.off(name) };
    }
    addEventListener(name, fn) {
      this.on(name, fn);
    }
    removeEventListener(name) {
      this.off(name);
    }
    remove() {
      this.dead = true;
    }
    unbindAll() {
      this.remove();
    }
  }
  const SDK = {
    Map: BrowserMap,
    Point,
    LatLng: class extends Point {
      constructor(lat, lng) {
        super(lng, lat);
      }
    },
    OverlayView: class {
      setMap(map) {
        if (map) this.draw();
        else this.onRemove();
      }
      getProjection() {
        return { fromLatLngToContainerPixel: pixel };
      }
    },
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {
      detached++;
    }
  };
  globalThis.document = {
    createElement: (tag) =>
      tag === 'canvas'
        ? {
            marks: [],
            getContext() {
              const canvas = this;
              return {
                scale() {},
                beginPath() {},
                fill() {},
                moveTo() {},
                rect(x, y, w, h) {
                  canvas.marks.push([x, y, w, h]);
                },
                arc(x, y, r) {
                  canvas.marks.push([x, y, r]);
                },
                // A synthetic vertical coastline. The left half of the mask is water.
                getImageData() {
                  const data = new Uint8Array(canvas.width * canvas.height * 4);
                  for (let y = 0; y < canvas.height; y++)
                    data.fill(255, y * canvas.width * 4, (y * canvas.width + canvas.width / 2) * 4);
                  return { data };
                },
              };
            },
          }
        : {
            style: {},
            remove() {
              host.nodes.delete(this);
            },
          },
    head: {
      appendChild(node) {
        const url = new URL(node.src || node.href);
        requests.push(url);
        if (node.src) globalThis[globals[provider]] = provider === 'google' ? { maps: SDK } : SDK;
        const callback = url.searchParams.get('callback');
        if (callback) globalThis[callback]();
        else node.onload();
      },
    },
  };
  t.after(() => {
    for (const name of ['document', 'ResizeObserver', ...Object.values(globals)]) delete globalThis[name];
    for (const url of requests)
      if (url.searchParams.has('callback')) delete globalThis[url.searchParams.get('callback')];
  });
  const camera = { center: [104, 4], zoom: 6 };
  for (provider of Object.keys(globals)) {
    const config = {
      maplibre: {},
      mapbox: {
        token: 'pk.synthetic',
        sdkUrl: 'https://sdk.test/map.js',
        cssUrl: 'https://sdk.test/map.css',
      },
      baidu: { key: 'synthetic', style: 'night', region: 'overseas' },
      google: { key: 'synthetic', mapId: 'custom-id' },
      tencent: { key: 'synthetic', style: 'custom-id', region: 'overseas' },
    }[provider];
    const handle = await create(host, provider === 'maplibre' ? { camera } : { provider, config, camera });
    const { map } = handle;
    if (provider === 'maplibre') assert.equal(map.options.style, 'https://tiles.openfreemap.org/styles/dark');
    if (provider === 'mapbox') {
      assert.equal(map.options.accessToken, config.token);
      assert.deepEqual(
        requests.slice(-2).map((url) => url.href),
        [config.sdkUrl, config.cssUrl]
      );
    }
    if (provider === 'baidu') assert.deepEqual(map.style, { styleId: 'night' });
    if (provider === 'google') assert.equal(map.options.mapId, config.mapId);
    if (provider === 'tencent') assert.equal(map.options.mapStyleId, config.style);
    assert.equal(handle.dataCrs, 'wgs84');
    assert.deepEqual(handle.getView(), camera);
    assert.deepEqual(handle.project(camera.center), { x: 104, y: 4 });
    const next = { center: [103, 5], zoom: 8 };
    handle.setView(next);
    assert.deepEqual(handle.getView(), next);
    let changes = 0;
    const unsubscribe = handle.onChange(() => {
      changes++;
    });
    const notify = map.events.values().next().value;
    notify();
    handle.resize();
    assert.equal(changes, 2);
    unsubscribe();
    notify();
    assert.equal(changes, 2);
    handle.destroy();
    handle.destroy();
    assert.equal(map.events.size, 0);
    assert.equal(map.dead, true);
    assert.equal(host.nodes.size, 0);
    assert.throws(() => handle.getView(), /destroyed/);
  }
  assert.equal(detached, 5);
  // GL uses a 512px world at zoom zero. The native SDKs use a different zoom basis.
  const data = {
    ...points,
    features: points.features.map((feature, i) => ({
      ...feature,
      geometry: { type: 'Point', coordinates: [i ? 50 : -50, 0] },
    })),
  };
  host.clientWidth = 800;
  host.clientHeight = 480;
  for (const [provider, config] of [
    ['maplibre', {}],
    [
      'mapbox',
      { token: 'pk.synthetic', sdkUrl: 'https://sdk.test/map.js', cssUrl: 'https://sdk.test/map.css' },
    ],
  ]) {
    const view = await create(host, { provider, config, data, basemap: { style: 'tech-blue' } });
    assert.equal(view.map.options.style.sources.streets.url.startsWith('mapbox://'), provider === 'mapbox');
    assert.equal(view.map.options.style.layers[0].paint['background-color'], '#102642');
    const { center, zoom } = view.getView();
    assert.deepEqual(center, [0, 0]);
    const projectedWidth = (100 / 360) * 512 * 2 ** zoom;
    assert.ok(projectedWidth <= host.clientWidth, 'Both endpoints must be visible');
    // A caller may pitch the map for the 3D hexagon and extrusion layers.
    assert.ok((view.map.options.maxPitch ?? 60) >= 45);
    view.map.options.pitch = 45;
    view.setView(camera);
    assert.equal(view.map.options.pitch, 45);
    view.destroy();
    const dots = await create(host, { provider, config, data, basemap: { style: 'dots' } });
    const baseLayers = structuredClone(dots.map.options.style.layers.filter((l) => l.id.startsWith('base-')));
    const src = dots.map.getSource('geo-basemap-dots');
    const before = dots.getView();
    assert.ok(src.canvas.marks.length);
    assert.ok(src.canvas.marks.every(([x, , r]) => x >= src.canvas.width / 4 - 1 && r === 1.05));
    src.canvas.marks.length = 0;
    dots.setDots({ preset: 'pixel', size: 4, spacing: 8 });
    assert.ok(src.canvas.marks.length);
    assert.ok(
      src.canvas.marks.every(([x, , w, h]) => x + 2 >= src.canvas.width / 4 - 1 && w === 4 && h === 4)
    );
    src.canvas.marks.length = 0;
    dots.setDots({ size: 3.25 });
    assert.ok(src.canvas.marks.length);
    assert.ok(src.canvas.marks.every(([, , w, h]) => w === 3.25 && h === 3.25));
    assert.equal(dots.map.getLayer('base-water').paint['fill-color'], '#3959a4');
    dots.setDots({ size: 4 });
    assert.equal(src.playing, false);
    assert.equal(dots.map.getSource('geo-basemap-dots'), src);
    assert.deepEqual(dots.getView(), before);
    assert.throws(() => dots.setDots({ size: 6, spacing: 3 }), /dots/);
    assert.equal(dots.map.getLayer('base-water').paint['fill-color'], '#3959a4');
    dots.map.removeLayer('geo-basemap-dots');
    dots.map.removeSource('geo-basemap-dots');
    dots.map.options.style.layers = view.map.options.style.layers;
    dots.map.events.get('style.load')();
    assert.ok(!dots.map.getSource('geo-basemap-dots'), 'An unrelated map style must not inherit dots');
    dots.map.options.style.layers = baseLayers;
    dots.map.events.get('style.load')();
    assert.equal(dots.map.getLayer('base-water').paint['fill-color'], '#3959a4');
    assert.equal(dots.map.getLayer('base-paper').paint['background-color'], '#3959a4');
    const restored = dots.map.getSource('geo-basemap-dots');
    assert.notEqual(restored, src);
    assert.equal(restored.canvas.marks[0][2], 4);
    dots.map.events.get('moveend')();
    dots.map.events.get('render')();
    assert.equal(restored.playing, false);
    dots.destroy();
    assert.equal(dots.map.events.size, 0);
    assert.equal(dots.map.sources.size, 0);
    assert.throws(() => dots.setDots({ preset: 'pixel' }), /destroyed/);
    const sat = await create(host, { provider, config, data, basemap: { style: 'satellite' } });
    if (provider === 'mapbox') assert.equal(sat.map.options.style, 'mapbox://styles/mapbox/satellite-v9');
    else assert.equal(sat.map.options.style.sources.satellite.type, 'raster');
    sat.destroy();
  }
});
