import {
  bindBasemapResources,
  createMapStyle,
  createViz,
  snapshotLabels,
  matchesFeature,
} from './map-components.js';
import { createBasemapPicker } from './basemap-picker.js';

// The bundled snapshot has a fixed, unquoted schema. Keep road IDs such as 89A intact.
async function loadFatalities() {
  const response = await fetch('../data/accidents.csv');
  if (!response.ok) throw Error('Missing highway observations');
  const [header, ...rows] = (await response.text()).trim().split(/\r?\n/);
  if (header !== 'state,type,id,year,incidents,fatalities' || !rows.length) {
    throw Error('Unexpected highway observations');
  }
  const byYear = new Map();
  for (const line of rows) {
    const fields = /^([A-Z]{2}),([A-Z]+),([A-Z0-9]+),(\d{4}),\d+,(\d+)$/.exec(line);
    if (!fields) throw Error('Invalid highway observation');
    const [, state, type, id, year, deaths] = fields;
    if (!byYear.has(year)) byYear.set(year, new Map());
    const roads = byYear.get(year);
    const key = `${state}-${type}-${id}`;
    if (roads.has(key)) throw Error('Duplicate highway observation');
    roads.set(key, Number(deaths));
  }
  return byYear;
}

async function main() {
  const { maplibregl } = globalThis;
  const $ = (id) => document.getElementById(id),
    cfg = JSON.parse($('config').textContent),
    fc = (features) => ({ type: 'FeatureCollection', metadata: { dataCrs: 'wgs84' }, features });
  const [data, fatalitiesByYear] = await Promise.all([
    fetch(`../data/${cfg.id}.json`).then((r) => {
      if (!r.ok) throw Error('data');
      return r.json();
    }),
    cfg.id === 'highways' ? loadFatalities() : null,
  ]);
  const years = fatalitiesByYear ? [...fatalitiesByYear.keys()].sort() : [];
  const map = new maplibregl.Map({
    container: 'map',
    style: createMapStyle(cfg.basemap),
    center: cfg.center,
    zoom: cfg.zoom,
    attributionControl: { compact: true },
  });
  bindBasemapResources(map, 'maplibre', cfg.basemap, maplibregl);
  // Fit overview bounds before the first render; compact panels need extra bottom space.
  if (cfg.bounds)
    map.fitBounds(cfg.bounds, {
      padding: { top: 32, bottom: innerWidth > 700 ? 32 : 120, left: 32, right: 32 },
      duration: 0,
      maxZoom: cfg.zoom,
    });
  map.addControl(new maplibregl.NavigationControl());
  const collapseAttribution = () => {
    const attribution = map.getContainer().querySelector('details.maplibregl-ctrl-attrib');
    if (attribution) {
      attribution.open = false;
      attribution.classList.remove('maplibregl-compact-show');
    }
  };
  collapseAttribution();
  map.on('load', () => requestAnimationFrame(collapseAttribution));
  let mode = cfg.modes[0],
    running = !matchMedia('(prefers-reduced-motion: reduce)').matches,
    ready = false,
    epoch = '08',
    year = years.at(-1),
    basemapMode = 'dark';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  $('collapse').onclick = () => {
    document.body.classList.toggle('collapsed');
    $('collapse').textContent = document.body.classList.contains('collapsed') ? '展开' : '收起';
  };
  if (self !== top) {
    document.body.classList.add('collapsed');
    $('collapse').textContent = '展开';
  }
  // Normalize the known gallery snapshots once and retain original properties for details.
  const taxis =
    cfg.id === 'taxis'
      ? fc(
          data.features.map((f) => ({
            ...f,
            id: f.properties.snapshot + '-' + f.properties.recordIndex,
            properties: { ...f.properties, __viz: { snapshot: f.properties.snapshot } },
          }))
        )
      : null;
  const magnitudeScale = { type: 'continuous', domain: [3, 5, 7], colors: ['#22d3ee', '#fb7185', '#fbbf24'] };
  const earthquakes =
    cfg.id === 'quakes'
      ? fc(
          data.features.map((f) => ({
            ...f,
            id: String(f.properties.eventId),
            properties: { ...f.properties, __viz: { value: f.properties.magnitude } },
          }))
        )
      : null;
  let standard;
  function showLayer(effect, features, spec) {
    standard = createViz(map, {
      effect,
      data: features,
      spec,
      id: 'gallery-' + cfg.id,
      onPick: ({ items: [item] }) => {
        if (!item) return;
        $('detail').textContent = Object.entries(item.properties)
          .filter(([key]) => !key.startsWith('__'))
          .map(([key, value]) => `${key}: ${value ?? '缺失'}`)
          .join('\n');
      },
      onError: () => {
        $('status').textContent = '图层加载失败，请刷新后重试';
      },
    });
  }
  const quakeColor = () =>
    basemapMode === 'imagery'
      ? '#facc15'
      : ['interpolate', ['linear'], ['get', 'magnitude'], 3, '#22d3ee', 5, '#fb7185', 7, '#fbbf24'];
  function syncQuakeBasemap(next) {
    basemapMode = next;
    if (cfg.id !== 'quakes') return;
    const color = quakeColor();
    // Update native paint in place so the breathing animation keeps its phase.
    const pulse = pulseEffect?.inspect().id;
    if (!pulse && ready) render();
    const layers = pulse ? [pulse + '-core', pulse + '-halo'] : [];
    for (const id of layers) {
      if (pulse && map.getLayer(id)?.source !== pulse) continue;
      map.setPaintProperty(id, 'circle-color-transition', { duration: 0, delay: 0 });
      map.setPaintProperty(id, 'circle-color', color);
      if (pulse && id === pulse + '-halo') {
        map.setPaintProperty(id, 'circle-stroke-color-transition', { duration: 0, delay: 0 });
        map.setPaintProperty(id, 'circle-stroke-color', color);
      }
    }
    $('legend').textContent =
      next === 'imagery'
        ? '黄色标记地震位置。波纹仅为强调，不代表影响范围。'
        : '颜色表示源震级；不同震级类型未统一。波纹仅为强调，不代表影响范围。';
  }
  const flightPalette = {
    Asia: { label: '亚洲', color: '#38bdf8' },
    Europe: { label: '欧洲', color: '#c4a0ff' },
    Oceania: { label: '大洋洲', color: '#fbbf24' },
    Africa: { label: '非洲', color: '#fb7185' },
  };
  let flightRegion = 'all',
    flightEffect,
    pulseEffect;
  const flightRows =
    cfg.id === 'flights'
      ? data.routes.map((r) => ({
          id: r.id,
          source: data.origin.position,
          target: r.airport.position,
          color: flightPalette[r.region]?.color ?? '#94a3b8',
          region: r.region,
          name: r.airport.name,
          city: r.airport.city,
          country: r.airport.country,
          iata: r.airport.iata,
        }))
      : [];
  if (cfg.id === 'flights') {
    const legend = document.createElement('div');
    legend.className = 'flight-legend';
    legend.setAttribute('aria-label', '目的地洲筛选');
    for (const [key, item] of [
      ['all', { label: '全部目的地', color: '#e2e8f0' }],
      ...Object.entries(flightPalette),
    ]) {
      const n = key === 'all' ? data.routes.length : data.routes.filter((r) => r.region === key).length;
      const button = document.createElement('button');
      button.dataset.region = key;
      button.setAttribute('aria-pressed', String(key === 'all'));
      const dot = document.createElement('span');
      dot.className = 'legend-dot';
      dot.style.background = item.color;
      button.append(dot, document.createTextNode(`${item.label} · ${n}`));
      button.onclick = () => {
        flightRegion = key;
        if (ready) render();
      };
      legend.append(button);
    }
    $('legend').before(legend);
  }
  function render() {
    standard?.destroy();
    standard = null;
    pulseEffect?.destroy();
    pulseEffect = null;
    let d = data,
      count;
    if (cfg.id === 'flights') {
      const initial = !flightEffect;
      if (initial)
        flightEffect = createViz(map, {
          effect: 'flight',
          spec: { deck: window.deck },
          data: flightRows,
          onPick: ({ items: [p] }) => {
            $('detail').textContent =
              `${p.name} (${p.iata})\n${p.city} · ${p.country}\n目的地：${flightPalette[p.region]?.label ?? p.region}`;
          },
        });
      count =
        initial && flightRegion === 'all'
          ? flightEffect.inspect().count
          : flightEffect.setFilter((r) => flightRegion === 'all' || r.region === flightRegion);
      if (!running) flightEffect.pause();
      document
        .querySelectorAll('[data-region]')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.region === flightRegion)));
    }

    if (cfg.id === 'quakes') {
      if (mode === '呼吸点') {
        pulseEffect = createViz(map, {
          effect: 'pulse',
          data,
          spec: { color: quakeColor() },
          onPick: ({ items: [f] }) => {
            $('detail').textContent = Object.entries(f.properties)
              .filter(([k]) => !k.startsWith('__'))
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n');
          },
        });
        if (!running) pulseEffect.pause();
      } else {
        showLayer(
          'points',
          earthquakes,
          basemapMode === 'imagery'
            ? { color: '#facc15', pointRadius: 5 }
            : { colorBy: 'value', colorScale: magnitudeScale, pointRadius: 5 }
        );
      }
    }
    if (cfg.id === 'taxis') {
      const snapshot = epoch;
      showLayer(
        mode === '热力' ? 'heatmap' : 'points',
        taxis,
        mode === '热力'
          ? {
              weight: 'count',
              heatRadiusStops: [
                [9, 12],
                [13, 22],
                [16, 32],
              ],
              heatIntensity: 0.16,
              heatOpacity: 0.8,
            }
          : { color: '#22d3ee', pointRadius: 3 }
      );
      count = standard.setFilter((f) => matchesFeature(f, { snapshot }));
    }
    if (cfg.id === 'highways') {
      const roads = fatalitiesByYear.get(year);
      d = fc(
        data.features.map((f, index) => {
          const { name, state, type, id, length } = f.properties;
          const fatalities = roads.get(`${state}-${type}-${id}`) ?? null;
          const value = fatalities !== null && length > 0 ? (fatalities / length) * 1000 : null;
          return {
            ...f,
            id: String(index),
            properties: { name, state, year, fatalities, value, __viz: { value } },
          };
        })
      );
      showLayer('line', d, {
        unit: '人/千英里',
        colorBy: 'value',
        missingColor: '#64748b',
        lineGlow: false,
        lineOpacity: 0.8,
        colorScale: { type: 'continuous', domain: [0, 50, 200], colors: ['#22d3ee', '#fbbf24', '#fb7185'] },
        ...(mode === '指标线宽'
          ? { widthBy: 'value', widthMaxValue: 200, minLineWidth: 1, lineWidth: 5, missingLineWidth: 0.6 }
          : { lineWidth: 1.5 }),
      });
    }
    $('count').textContent = (count ?? d.features.length).toLocaleString();
    $('detail').textContent = '点击地图查看详情';
    document
      .querySelectorAll('[data-mode]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  }
  function syncPause() {
    for (const effect of [flightEffect, pulseEffect]) if (effect) running ? effect.play() : effect.pause();
    $('pause').textContent = running ? '暂停动画' : '播放动画';
  }
  reduced.addEventListener('change', (e) => {
    if (e.matches) running = false;
    syncPause();
  });
  $('pause').onclick = () => {
    running = !running;
    syncPause();
  };
  syncPause();
  $('pause').hidden = !['flights', 'quakes'].includes(cfg.id);
  for (const m of cfg.modes.length > 1 ? cfg.modes : []) {
    const b = document.createElement('button');
    b.textContent = m;
    b.dataset.mode = m;
    b.onclick = () => {
      mode = m;
      if (ready) render();
    };
    $('modes').append(b);
  }
  if (cfg.id === 'taxis' || cfg.id === 'highways') {
    const select = document.createElement('select');
    select.setAttribute('aria-label', cfg.id === 'taxis' ? '快照时段' : '统计年份');
    const values = taxis ? snapshotLabels(taxis.features) : years;
    for (const v of values) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = cfg.id === 'taxis' ? v + ':00 快照' : v + ' 年';
      select.append(o);
    }
    select.value = cfg.id === 'taxis' ? epoch : year;
    select.onchange = () => {
      if (cfg.id === 'taxis') epoch = select.value;
      else year = select.value;
      if (ready) render();
    };
    $('modes').append(select);
  }
  map.on('error', () => {
    $('status').textContent = '资源加载失败，请检查网络后刷新';
  });
  function initialize() {
    if (ready) return;
    ready = true;
    if (cfg.basemaps?.imagery)
      map.addControl(
        createBasemapPicker({
          imagery: cfg.basemaps.imagery,
          onError: (error) => {
            $('status').textContent = error.message;
          },
          onChange: (next) => {
            syncQuakeBasemap(next);
            $('status').textContent = '';
          },
        }),
        'bottom-left'
      );
    render();
    const bounds = flightEffect?.inspect().bounds;
    if (bounds) {
      map.setPitch(38);
      map.fitBounds(bounds, {
        padding: { top: 70, bottom: 100, left: innerWidth > 700 ? 350 : 35, right: 130 },
        duration: 0,
        maxZoom: 2.5,
      });
    }
    $('status').textContent = '';
  }
  map.on('load', initialize);
  if (map.loaded()) initialize();
  window.addEventListener(
    'pagehide',
    () => {
      standard?.destroy();
      flightEffect?.destroy();
      pulseEffect?.destroy();
      map.remove();
    },
    { once: true }
  );
}
main().catch(() => {
  document.getElementById('status').textContent = '数据或地图初始化失败，请检查网络后刷新。';
});
