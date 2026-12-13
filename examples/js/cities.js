import { waitForBasemapStyle } from './map-components.js';
import { $, choices, fc, mount, params, ranking, report, scale, element, reduced } from './atlas-map.js';

const years = ['1950', '1975', '2000'];
const million = 1_000_000;
const stops = [0, million, 3 * million, 6 * million, 10 * million];
const palette = ['#2762ed', '#318dff', '#32bcff', '#76dcff', '#dcfaff'];
const compact = innerWidth <= 760;
const population = (n) => (n / 10000).toLocaleString('zh-CN', { maximumFractionDigits: 1 });

mount({
  file: 'urban.geojson', ocean: 'ocean.geojson', center: [0, 25], bounds: [[-180, -52], [180, 72]],
  basemap: {
    style: 'dots',
    dots: {
      preset: 'glow', shape: 'hexagon', size: compact ? 1.4 : 2.2, spacing: compact ? 4 : 6, layout: 'staggered',
      color: ['#416dab', '#528dd6', '#488ed7', '#3870c0'], opacity: 0.68, glow: 0.16,
      backgroundColor: '#061123', landColor: '#0c2040',
    },
  },
}, async ({ data, map, layer, focus }) => {
  // Keep all three snapshots in one layer so the radius scale is stable across years.
  const snapshots = fc(years.flatMap((year) => data.features.map((city) => ({
    ...city, id: city.id + '-' + year,
    properties: { ...city.properties, year, __viz: { label: city.properties.name, value: city.properties['p' + year] } },
  }))));
  let year = years.includes(params.get('year')) ? params.get('year') : '2000';
  let selected = null;
  function pick({ items }) {
    if (items.length) showCity(items[0]);
  }
  const dots = layer({
    id: 'city-lights', effect: 'points', data: snapshots,
    spec: {
      colorBy: 'value', sizeBy: 'value', minRadius: compact ? 0.5 : 0.8, pointRadius: compact ? 4.6 : 8, strokeWidth: 0,
      glow: true, glowRadius: compact ? 3 : 5.6, glowIntensity: 0.4, opacity: 0.98,
      colorScale: { type: 'continuous', domain: stops, colors: palette },
    },
    onPick: pick,
  });
  await dots.ready;
  await waitForBasemapStyle(map);
  const rings = layer({
    id: 'megacities', effect: 'pulse',
    data: fc(snapshots.features.filter((c) => c.properties.__viz.value >= 10 * million)),
    spec: { color: '#9feaff', radius: compact ? 1.8 : 2.7, period: 3200 },
    onPick: pick,
  });
  const motion = element('button', '暂停光圈');
  motion.className = 'toggle-flows';
  motion.hidden = reduced.matches;
  motion.onclick = () => {
    if (rings.inspect().paused) rings.play();
    else rings.pause();
    motion.textContent = rings.inspect().paused ? '继续光圈' : '暂停光圈';
  };
  $('edition').textContent = '1950 — 2000';
  $('intro').textContent = data.features.length + ' 个城市聚集区的历史人口估计';
  const metric = $('total').parentElement;
  const mega = element('strong', '');
  mega.id = 'mega-count';
  $('unit').textContent = '人口达百万';
  metric.append(mega, element('span', '其中达千万'));
  metric.before($('filters'));
  const legend = element('div', '');
  legend.className = 'city-legend';
  legend.append(element('span', '城市人口（万人）'), motion);
  $('bands').before(legend);
  scale(palette, stops.map(population));
  $('ticks').lastChild.append('+');
  const heading = element('h2', '人口规模前三');
  $('ranking').before(heading);
  const mark = choices('选择人口年份', years.map((value) => [value, value]), (next) => {
    year = next;
    display();
  });

  // Label the leaders on the map itself. When inspecting a city, give it the only label.
  const labels = Array.from({ length: 3 }, () => {
    const tag = element('span', '');
    tag.className = 'city-label';
    tag.setAttribute('aria-hidden', 'true');
    return new maplibregl.Marker({ element: tag, anchor: 'bottom', offset: [0, -10] });
  });
  let largest;
  function showCity(city) {
    selected = city;
    labels.forEach((marker, i) => {
      const point = city ? (i === 0 ? city : null) : largest[i];
      if (!point) return marker.remove();
      const tag = marker.getElement();
      tag.textContent = point.properties.name;
      if (city) tag.append(element('small', ' · ' + population(city.properties['p' + year]) + ' 万人'));
      tag.classList.toggle('selected', !!city);
      // Place the southern label below the cluster of North American cities.
      tag.classList.toggle('south', !city && point.geometry.coordinates[1] < 30);
      marker.setLngLat(point.geometry.coordinates).addTo(map);
    });
    const detail = $('detail');
    if (!city) {
      detail.textContent = '点选城市，比较三期人口变化';
      return;
    }
    const p = city.properties;
    detail.replaceChildren(element('strong', p.name + ' · 人口（万人）'));
    for (const y of years) {
      const entry = element('span', y);
      if (y === year) entry.setAttribute('aria-current', 'true');
      entry.append(element('b', population(p['p' + y])));
      detail.append(entry);
    }
  }
  $('reset').addEventListener('click', () => showCity(null));
  function display() {
    const field = 'p' + year;
    const visible = (feature) => feature.properties.year === year;
    dots.setFilter(visible);
    mega.textContent = rings.setFilter(visible);
    $('total').textContent = data.features.filter((city) => city.properties[field] >= million).length;
    largest = [...data.features].sort((a, b) => b.properties[field] - a.properties[field]).slice(0, 3);
    const max = largest[0].properties[field];
    ranking(largest.map((c) => [c.properties.name, population(c.properties[field]) + ' 万人', c.properties[field] / max * 100, c]),
      (c) => {
        showCity(c);
        const [x, y] = c.geometry.coordinates;
        focus([[x - 7, y - 5], [x + 7, y + 5]], 5);
      });
    showCity(selected);
    mark(year);
    report({ year });
  }
  display();
  return () => labels.forEach((marker) => marker.remove());
});
