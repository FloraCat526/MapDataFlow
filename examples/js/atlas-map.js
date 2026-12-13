import { applyBasemap, createMapStyle, createViz } from './map-components.js';

export const $ = (id) => document.getElementById(id);
export const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const params = new URLSearchParams(location.search);
export const report = (detail) => document.dispatchEvent(new CustomEvent('mapdataflow:filter', { detail }));
export const fc = (features) => ({ type: 'FeatureCollection', metadata: { dataCrs: 'wgs84' }, features });

export function element(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

export function choices(label, entries, select) {
  const filters = $('filters');
  filters.setAttribute('aria-label', label);
  for (const [key, title] of entries) {
    const button = element('button', title);
    button.dataset.option = key;
    button.onclick = () => select(key);
    filters.append(button);
  }
  return (selected) => {
    for (const button of filters.children)
      button.setAttribute('aria-pressed', String(button.dataset.option === selected));
  };
}

export function ranking(rows, select) {
  $('ranking').replaceChildren(...rows.map(([name, label, percent, item]) => {
    const button = element('button', '');
    button.className = 'rank';
    button.append(element('span', name), element('span', label));
    button.style.setProperty('--share', percent + '%');
    button.onclick = () => select(item);
    return button;
  }));
}

export function scale(colors, ticks) {
  $('bands').style.background = 'linear-gradient(90deg,' + colors.join(',') + ')';
  $('ticks').replaceChildren(...ticks.map((label) => element('span', label)));
}

export async function mount({ file, basemap, center, bounds, ocean }, init) {
  try {
    // Stylesheets and scripts can fail independently on the primary CDN.
    const dist = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl';
    const css = document.querySelector('link[href$="maplibre-gl.css"]');
    if (!css.sheet) css.href = dist + '.css';
    if (!window.maplibregl) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.onload = resolve;
        script.onerror = reject;
        script.src = dist + '.js';
        document.head.append(script);
      });
    }
    document.body.classList.toggle('folded', innerHeight < 490);
    const style = createMapStyle(basemap);
    if (ocean) {
      // A local ocean polygon supplies the dot mask at every zoom without a tile service.
      style.sources.streets = {
        type: 'geojson', data: new URL('../data/' + ocean, import.meta.url).href,
        attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
      };
      for (const layer of style.layers) {
        if (layer.source !== 'streets') continue;
        delete layer['source-layer'];
        if (layer.id === 'base-river') layer.layout = { visibility: 'none' };
      }
    }
    const map = new maplibregl.Map({
      container: 'map', style, center, zoom: 2, minZoom: -1,
      attributionControl: { compact: true }, renderWorldCopies: false, dragRotate: false,
    });
    const background = applyBasemap(map, basemap);
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    const [data] = await Promise.all([
      fetch('../data/' + file).then((r) => {
        if (!r.ok) throw Error('Missing atlas data');
        return r.json();
      }),
      background.ready, map.loaded() ? null : map.once('load'),
    ]);
    const key = document.querySelector('.story-key');
    const world = basemap.style === 'dots';
    let explored = false;
    let fitTimer;
    function fit(area = bounds, duration = 0, maxZoom = 5.5) {
      if (world) {
        map.fitBounds(area, { padding: 2, maxZoom, duration: reduced.matches ? 0 : duration, retainPadding: false });
        return;
      }
      const box = key.getBoundingClientRect();
      const phone = innerWidth <= 760;
      const folded = document.body.classList.contains('folded');
      const top = document.querySelector('.maplibregl-ctrl-top-right').getBoundingClientRect().top + 8;
      const left = phone || folded ? 18 : Math.ceil(box.right + 16);
      const cover = phone && !folded ? innerHeight - box.top + 15 : 68;
      const bottom = Math.max(8, Math.min(cover, innerHeight - top - 90));
      map.fitBounds(area, {
        padding: { left, right: phone ? 18 : 42, top, bottom },
        duration: reduced.matches ? 0 : duration, maxZoom, retainPadding: false,
      });
    }
    function fold(hidden) {
      document.body.classList.toggle('folded', hidden);
      $('fold').setAttribute('aria-expanded', String(!hidden));
      $('fold').textContent = hidden ? '展开' : '收起';
      $('fold').title = $('fold').textContent + '图例';
    }
    $('fold').onclick = () => {
      fold(!document.body.classList.contains('folded'));
      if (world) map.resize();
      else if (!explored) fit(bounds, 420);
    };
    fold(document.body.classList.contains('folded'));
    const reset = () => { explored = false; fit(bounds, 550); };
    $('reset').onclick = reset;
    map.on('movestart', (e) => { if (e.originalEvent) explored = true; });
    map.on('resize', () => {
      // Keep both coasts visible while the gallery drawer changes the world viewport.
      if (world) {
        if (!explored) fit();
        return;
      }
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => { if (!explored) fit(); }, 120);
    });
    const layers = new Set();
    function layer(options) {
      const viz = createViz(map, options);
      layers.add(viz);
      return viz;
    }
    const dispose = await init({
      map, layer, data, reset,
      focus(area, zoom) { explored = true; fit(area, 680, zoom); },
    });
    await Promise.all([...layers].map((v) => v.ready));
    map.resize();
    if (!explored) fit();
    const attribution = document.querySelector('.maplibregl-ctrl-attrib');
    if (attribution) {
      attribution.open = false;
      attribution.classList.remove('maplibregl-compact-show');
    }
    $('status').textContent = '';
    map.once('render', () => { document.body.dataset.mapReady = 'true'; });
    map.triggerRepaint();
    addEventListener('pagehide', (event) => {
      if (event.persisted) return;
      clearTimeout(fitTimer);
      dispose?.();
      for (const item of layers) item.destroy();
      background.destroy();
      map.remove();
    });
  } catch (error) {
    console.error(error);
    $('status').textContent = '地图加载失败，请检查网络后重试';
  }
}
