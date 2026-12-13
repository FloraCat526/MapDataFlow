import { $, choices, element, fc, mount, params, ranking, reduced, report, scale } from './atlas-map.js';

import { waitForBasemapStyle } from './map-components.js';

const colors = ['#51a5ff', '#43e2ec', '#ffdc87', '#ff867e', '#ff5a91'];
const point = (p) => p.slice(0, 2);
const geometry = (type, coordinates, storm, key, value, timestamps) => ({
  type: 'Feature', id: storm.id + '-' + key, geometry: { type, coordinates },
  properties: { storm: storm.id, timestamps, __viz: { label: storm.zh, value } },
});

function paths(records) {
  const legs = [], tracks = [], samples = [];
  for (const storm of records) {
    const { points, breaks } = storm;
    const bounds = [0, ...breaks, points.length];
    for (let i = 1; i < bounds.length; i++) {
      // A system may drop below tropical-storm strength and later return.
      const part = points.slice(bounds[i - 1], bounds[i]);
      if (part.length >= 2) tracks.push(geometry('LineString', part.map(point), storm,
        'path-' + i, storm.peak, part.map((p) => p[3])));
      part.forEach((p, j) => {
        samples.push(geometry('Point', point(p), storm, 'sample-' + i + '-' + j, p[2]));
        const next = part[j + 1];
        if (next && (next[0] !== p[0] || next[1] !== p[1]))
          legs.push(geometry('LineString', [point(p), point(next)], storm, i + '-' + j, p[2]));
      });
    }
  }
  return { legs: fc(legs), tracks: fc(tracks), samples: fc(samples) };
}

mount({
  file: 'storms.json', basemap: { style: 'tech-blue' }, center: [138, 25],
  bounds: [[102, 5], [179.5, 46]],
}, async ({ data, map, layer, focus, reset }) => {
  // Keep country names out of the key and off the storm paths.
  map.setLayoutProperty('base-country', 'visibility', 'none');
  const byId = new Map(data.map((s) => [s.id, s]));
  const { legs, tracks, samples } = paths(data);
  const encoding = { colorBy: 'value', colorScale: { type: 'continuous', domain: [35, 55, 75, 95, 115], colors } };
  const years = ['all', '2023', '2024', '2025'];
  let year = years.includes(params.get('year')) ? params.get('year') : 'all';
  let active, frame, paused = reduced.matches;
  const selectPath = ({ items: [feature] }) => {
    const storm = byId.get(feature?.properties.storm);
    if (storm && storm !== active) select(storm);
  };
  const lines = layer({
    id: 'storm-wind', effect: 'line', data: legs, onPick: selectPath,
    spec: { ...encoding, lineGlow: true, widthBy: 'value', minLineWidth: 0.3, lineWidth: 3.1,
      lineOpacity: 0.87, widthMaxValue: 115 },
  });
  const observations = layer({
    id: 'storm-fixes', effect: 'points', data: samples, onPick: selectPath,
    spec: { ...encoding, pointRadius: 1.4, strokeWidth: 0, opacity: 0.78 },
  });
  await Promise.all([lines.ready, observations.ready]);
  // MapLibre reloads its style after adding sources. Register motion layers in order.
  const flows = [];
  for (const [index, duration] of [4700, 5900, 7200].entries()) {
    await waitForBasemapStyle(map);
    flows.push(layer({
      id: 'storm-flow-' + index, effect: 'flow',
      data: fc(tracks.features.filter((_, i) => i % 3 === index)),
      spec: { duration, trailLength: 0.18, lineWidth: 1.15, opacity: 0, color: '#e6fcff' },
    }));
  }
  await waitForBasemapStyle(map);
  const replay = layer({
    id: 'storm-replay', effect: 'track', data: fc([]),
    spec: { duration: 15500, maxGap: 6 * 3600_000, color: '#fff7cd', baseColor: '#bbe1ff', lineWidth: 0.65, radius: 5 },
  });
  replay.pause();
  const timeline = document.querySelector('.timeline');
  const play = element('button', '');
  const slider = element('input', '');
  const clock = element('output', '');
  const back = element('button', '全部路径');
  const toggle = element('button', '');
  toggle.className = 'toggle-flows';
  const featured = element('button', '');
  featured.className = 'toggle-flows featured';
  const profile = element('div', '');
  profile.className = 'wind-profile';
  const bars = element('div', '');
  const readout = element('span', '');
  const cursor = element('i', '');
  bars.className = 'wind-bars';
  profile.append(readout, bars);
  $('ranking').before(toggle, featured, profile);
  function drawProfile() {
    const { start, end } = replay.inspect();
    const dots = active.points.map(([, , speed, date]) => {
      const bar = element('span', '');
      const time = Date.parse(date);
      const x = (time - start) / (end - start);
      bar.style.left = (x * 100) + '%';
      bar.style.height = (speed / 115 * 100) + '%';
      bar.style.background = colors[Math.round((speed - 35) / 20)];
      bar.title = date.slice(5, 16).replace('T', ' ') + ' UTC · ' + speed + ' 节';
      return bar;
    });
    bars.replaceChildren(...dots, cursor);
  }
  slider.type = 'range';
  slider.min = 0;
  slider.max = 1000;
  slider.setAttribute('aria-label', '气旋回放时间');
  timeline.append(play, slider, clock, back);
  scale(colors, ['35', '55', '75', '95', '115 节']);
  $('intro').textContent = '颜色和线宽表示路径各段起点的最大持续风速（10 分钟平均）。';
  const mark = choices('按年份筛选', years.map((y) => [y, y === 'all' ? '三年' : y]), (key) => {
    year = key;
    select(null);
  });
  function updateClock() {
    if (!active) return;
    const { progress, time, paused } = replay.inspect();
    slider.value = Math.round(progress * 1000);
    cursor.style.left = (progress * 100) + '%';
    const previous = active.points.findLastIndex((p) => Date.parse(p[3]) <= time);
    const inGap = active.breaks.includes(previous + 1) && Date.parse(active.points[previous][3]) !== time;
    const message = inGap ? '无符合条件的观测' : '上一次记录  ·  ' + active.points[previous][2] + ' 节';
    if (readout.textContent !== message) readout.textContent = message;
    clock.textContent = new Date(time).toISOString().slice(5, 16).replace('T', ' ') + ' UTC';
    slider.setAttribute('aria-valuetext', clock.textContent);
    play.textContent = paused ? '播放' : '暂停';
    if (!paused) frame = requestAnimationFrame(updateClock);
  }
  function motion() {
    for (const flow of flows) paused || active ? flow.pause() : flow.play();
    toggle.textContent = paused ? '播放方向流光' : '暂停方向流光';
    if (!active) return;
    cancelAnimationFrame(frame);
    if (paused) replay.pause();
    else replay.play();
    updateClock();
  }
  play.onclick = toggle.onclick = () => { paused = !paused; motion(); };
  slider.oninput = () => {
    paused = true;
    replay.seek(Number(slider.value) / 1000);
    motion();
  };
  back.onclick = () => select(null);
  function select(storm, initial = false) {
    const subset = data.filter((s) => year === 'all' || String(s.year) === year);
    const ids = new Set(storm ? [storm.id] : subset.map((s) => s.id));
    const keep = (feature) => ids.has(feature.properties.storm);
    cancelAnimationFrame(frame);
    replay.pause();
    // Keep isolated observations on the clock. The layer breaks the line at gaps over six hours.
    replay.setData(fc(storm ? [geometry('LineString', storm.points.map(point), storm,
      'replay', storm.peak, storm.points.map((p) => p[3]))] : []));
    active = storm;
    lines.setFilter(keep);
    observations.setFilter(keep);
    for (const flow of flows) flow.setFilter((f) => !storm && keep(f));
    toggle.hidden = featured.hidden = Boolean(storm);
    profile.hidden = !storm;
    timeline.hidden = !storm;
    document.body.classList.toggle('playing', Boolean(storm));
    mark(year);
    if (storm) {
      const { points, name, zh, peak } = storm;
      replay.seek(0);
      drawProfile();
      $('edition').textContent = storm.year + '  /  ' + name;
      $('total').textContent = peak;
      $('unit').textContent = '节 · ' + zh + ' 峰值风速';
      $('detail').textContent = points[0][3].slice(0, 10) + ' 至 ' + points.at(-1)[3].slice(0, 10) +
        '，按 UTC 时间在相邻观测点间插值。' + (storm.breaks.length ? '观测相隔超过 6 小时的区间留空。' : '');
      const area = new maplibregl.LngLatBounds();
      for (const p of points) area.extend(point(p));
      focus(area, 5.8);
    } else {
      $('edition').textContent = '西北太平洋  /  ' + (year === 'all' ? '2023 — 2025' : year);
      $('total').textContent = subset.length;
      $('unit').textContent = '个热带气旋 · ' + subset.filter((s) => s.peak >= 64).length + ' 个达台风级';
      $('detail').textContent = '仅显示热带风暴及以上时段。流光指示方向，点选路径按观测时间回放。';
      if (!initial) reset();
    }
    const top = [...subset].sort((a, b) => b.peak - a.peak).slice(0, 3);
    featured.textContent = '回放' + top[0].zh + ' →';
    featured.onclick = () => select(top[0]);
    ranking(top.map((s) => [s.zh + '  ·  ' + s.year, s.peak + ' 节  ↗', s.peak / 115 * 100, s]), select);
    motion();
    report({ year, storm: storm?.id || '' });
  }
  $('reset').onclick = () => select(null);
  const chosen = byId.get(params.get('storm'));
  select(chosen && (year === 'all' || String(chosen.year) === year) ? chosen : null, true);
  return () => cancelAnimationFrame(frame);
});
