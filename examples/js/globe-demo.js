// Presentation and filters are specific to these examples, not the exported globe component.
(() => {
  const get = (selector) => document.querySelector(selector);
  const params = new URLSearchParams(location.search);
  const report = (detail) => document.dispatchEvent(new CustomEvent('mapdataflow:filter', { detail }));
  const controls = (label, choices, select) => {
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    group.className = 'view-options';
    for (const [id, title] of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = title;
      button.dataset.option = id;
      button.onclick = () => select(id);
      group.append(button);
    }
    get('#legend').before(group);
    return (value) => {
      for (const button of group.children)
        button.setAttribute('aria-pressed', String(button.dataset.option === value));
    };
  };

  function flights(layer) {
    const routes = layer.input;
    const choices = [['all', '全部'], ['asia', '亚洲'], ['europe', '欧洲'], ['oceania', '大洋洲'], ['africa', '非洲']];
    get('.eyebrow').textContent = '航空网络   /   2014 年 6 月';
    get('#legend').replaceChildren();
    function select(region) {
      const filtered = region === 'all' ? routes : routes.filter((row) => row.category.toLowerCase() === region);
      if (layer.input !== filtered) layer.setData(filtered);
      get('.number').textContent = filtered.length;
      get('#detail').textContent = '';
      mark(region);
      report({ region });
    }
    const mark = controls('按目的地洲筛选', choices, select);
    for (const button of document.querySelectorAll('.view-options button')) {
      const id = button.dataset.option;
      if (id === 'all') continue;
      const rows = routes.filter((r) => r.category.toLowerCase() === id);
      const count = document.createElement('span');
      count.textContent = rows.length;
      button.style.setProperty('--swatch', layer.categoryColors.get(rows[0].category));
      button.append(count);
    }
    const requested = params.get('region');
    select(choices.some(([id]) => requested === id) ? requested : 'all');
  }

  async function cities(globe) {
    // Keep shared bubble links working without a layer picker in the panel.
    const bubble = params.get('layer') === 'bubble';
    const surface = globe.getLayer('heat-surface');
    const bubbles = globe.getLayer('bubble');
    const active = bubble ? bubbles : surface;
    const legend = get('#legend');
    const key = bubble ? legend.lastElementChild : legend.firstElementChild;
    const caption = document.createElement('span');
    caption.className = 'legend-caption';
    caption.textContent = bubble ? '气泡面积 · 人口估计' : '当年相对热度 · 人口加权';
    key.querySelector('.legend-caption').replaceWith(caption);
    key.querySelector('.key-content').hidden = false;
    legend.replaceChildren(key);
    if (bubble) {
      surface.setVisible(false);
      bubbles.setVisible(true);
      get('.description').textContent = '每个气泡代表一个城市聚集区。三期面积标尺相同，点选气泡可查看人口。';
    }

    get('.eyebrow').textContent = '城市聚集区   /   2000 年';
    const response = await fetch('../data/urban.geojson');
    if (!response.ok) throw Error('Missing urban snapshots');
    const samples = await response.json();
    const years = ['1950', '1975', '2000'];
    const markYear = controls('按年份选择', years.map((key) => [key, key]), draw);
    let renderedYear = '2000';
    function draw(year) {
      const field = 'p' + year;
      if (renderedYear !== year) {
        active.setData({
          ...samples, features: samples.features.map((f) => ({
            ...f, properties: { __viz: { label: f.properties.name, value: f.properties[field] } },
          })),
        });
        renderedYear = year;
      }
      markYear(year);
      get('.eyebrow').textContent = '城市聚集区   /   ' + year + ' 年';
      get('.number').textContent = samples.features.filter((c) => c.properties[field] >= 1000000).length;
      get('.measure').textContent = '个样本达到百万人口';
      get('#detail').textContent = '';
      report({ year, layer: bubble ? 'bubble' : 'surface' });
    }
    const requested = params.get('year');
    draw(years.includes(requested) ? requested : '2000');
  }

  async function nightLights(globe) {
    const cores = globe.getLayer('night-cores');
    get('.eyebrow').textContent = 'NASA  /  BLACK MARBLE  ·  2016';
    get('.legend-caption').textContent = '夜光亮度 · 影像灰度';
    get('.scale-labels').firstElementChild.textContent = '暗';
    get('.scale-labels').lastElementChild.textContent = '亮';
    const small = matchMedia('(max-width: 700px), (max-height: 600px)');
    const coreStyle = cores.options.style;
    const soft = {
      ...coreStyle, pickable: false, breathIntensity: 0,
      radius: [0.15, 0.49], intensity: [0.27, 0.70], opacity: 0.88,
      glowRadius: 2.3, glowIntensity: 0.22,
    };
    const coreSize = () => small.matches
      ? { radius: [0.14, 0.61], glowRadius: 2.6, glowIntensity: 0.24, opacity: 0.8 }
      : { ...coreStyle, opacity: 1 };
    const softSize = () => small.matches
      ? { ...soft, radius: [0.12, 0.36], glowRadius: 1.6, glowIntensity: 0.14, opacity: 0.72 }
      : soft;
    if (small.matches) cores.setStyle(coreSize());
    const response = await fetch('../data/night-lights.json');
    if (!response.ok) throw Error('Night light samples unavailable');
    const { width, height, byGray } = await response.json();
    // Pixel indices run west to east, starting at the north-west corner of the raster.
    // The embedded cores already contain all pickable pixels at gray level 255.
    const data = [];
    for (let value = 1; value < 255; value++) {
      for (const index of byGray[value] || []) {
        const lng = ((index % width) + 0.5) * 360 / width - 180;
        const lat = 90 - (Math.floor(index / width) + 0.5) * 180 / height;
        data.push({ geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { value } });
      }
    }
    const background = globe.addLayer({
      id: 'night-background', effect: 'points', data, minValue: 0, maxValue: 255,
      style: softSize(),
    });
    small.addEventListener('change', () => {
      cores.setStyle(coreSize());
      background.setStyle(softSize());
    });
    get('.number').textContent = (cores.count + background.count).toLocaleString('zh-CN');
    get('.measure').textContent = '个夜光采样点';
    get('.legend-caption').textContent = '夜光亮度 · 灰度 1 – 255';
  }

  async function population(globe) {
    const earth = globe.globeMaterial();
    earth.color.set('#09557d');
    earth.emissive.set('#000c1d');
    get('.eyebrow').textContent = 'WorldPop   /   2024 年';
    const legend = get('#legend');
    legend.replaceChildren();
    const response = await fetch('../data/population-grid.json');
    if (!response.ok) throw Error('Population grid unavailable');
    const { cells, step } = await response.json();
    const data = cells.map(([lng, lat, value]) => ({
      geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { value },
    }));

    // Height stays linear above the last color stop. Keep isolated peaks thin even on mobile.
    const colors = ['#fffdda', '#ffe376', '#ff8210', '#f40018'];
    const small = matchMedia('(max-width: 700px)');
    const altitude = globe.getLayer('population-regions').style.height;
    const columns = globe.addLayer({
      id: 'population', effect: 'column', data, minValue: 0, maxValue: 9_000_000,
      getHeight: ({ value }) => 0.002 + value / 25_000_000,
      getRadius: ({ value }) => (small.matches ? 1.6 : 1) * (0.026 + 0.104 * Math.min(value / 600_000, 1) ** 0.8),
      style: {
        colors, scale: 'sqrt', opacity: 1, pickable: false, altitude,
        sides: 4, riseDuration: 1350,
      },
    });
    small.addEventListener('change', () => columns.setData(data));
    const total = cells.reduce((sum, cell) => sum + cell[2], 0);
    get('.number').textContent = (total / 1e8).toFixed(2);
    get('.measure').textContent = '亿人 · 全球估算人口';
    const caption = document.createElement('span');
    caption.className = 'legend-caption';
    caption.textContent = `每格估算人口 · ${step}° × ${step}°`;
    const bar = document.createElement('div');
    bar.className = 'scale-bar';
    bar.style.background = 'linear-gradient(90deg,' + colors.join(',') + ')';
    const ticks = document.createElement('div');
    ticks.className = 'scale-labels';
    for (const title of ['0', '100万', '400万', '900万+']) {
      const tick = document.createElement('span');
      tick.textContent = title;
      ticks.append(tick);
    }
    legend.replaceChildren(caption, bar, ticks);
  }

  function nobel(globe, resetView) {
    const roster = JSON.parse(get('#nobel-roster').textContent);
    const groups = ['nobel-one', 'nobel-several', 'nobel-many'].map((id) => globe.getLayer(id));
    const places = groups.flatMap((layer) => layer.input.features);
    const small = matchMedia('(max-width: 700px)');
    const labelCities = new Set(globe.getLabels().cities);
    const styles = groups.map((layer) => layer.style);
    // Keep the time between wave fronts constant while reducing overlap on phones.
    const resize = () => groups.forEach((group, index) => {
      const { radius, pulse, rings, pulseRadius, duration } = styles[index];
      const scale = small.matches ? 0.72 : 1;
      const patch = { radius: Array.isArray(radius) ? radius.map((n) => n * scale) : radius * scale };
      if (pulse) {
        patch.rings = small.matches ? 2 : rings;
        patch.pulseRadius = pulseRadius * patch.rings / rings;
        patch.duration = duration * patch.rings / rings;
      }
      group.setStyle(patch);
    });
    if (small.matches) resize();
    small.addEventListener('change', resize);
    const prizes = {
      all: '全部奖项', physics: '物理学奖', chemistry: '化学奖', medicine: '生理学或医学奖',
      literature: '文学奖', peace: '和平奖', economics: '经济学奖',
    };
    const panel = get('.panel');
    const legend = get('#legend');
    const detail = get('#detail');
    const credit = document.createElement('span');
    credit.textContent = 'Nobel Prize   /   ';
    get('.eyebrow').replaceChildren(credit, '1901 – 2026');
    const fields = document.createElement('div');
    fields.className = 'nobel-fields';
    function picker(title) {
      const label = document.createElement('label');
      const select = document.createElement('select');
      select.setAttribute('aria-label', title);
      label.append(title, select);
      fields.append(label);
      return select;
    }
    const prize = picker('奖项');
    const birthplace = picker('出生地');
    for (const [id, name] of Object.entries(prizes)) prize.add(new Option(name, id));
    if (Object.hasOwn(prizes, params.get('prize'))) prize.value = params.get('prize');
    legend.after(fields);
    legend.replaceChildren();
    for (const [i, title] of ['1 人', '2–9 人', '10 人及以上'].entries()) {
      const key = document.createElement('span');
      key.textContent = title;
      key.style.setProperty('--ink', groups[i].style.colors[0]);
      legend.append(key);
    }
    fields.after(detail);
    const visible = new Map();
    function choose(id, focus) {
      birthplace.value = id;
      detail.replaceChildren();
      panel.classList.toggle('has-place', Boolean(id));
      if (!id) return;
      const { point, people } = visible.get(id);
      if (focus && point) {
        const [lng, lat] = point.geometry.coordinates;
        const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650;
        globe.pointOfView({ lng, lat, altitude: small.matches ? 2.1 : 1.25 }, duration);
      }
      const list = document.createElement('ul');
      list.setAttribute('aria-label', '获奖者名单');
      list.tabIndex = 0;
      for (const person of people) {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = 'https://www.nobelprize.org/laureate/' + person.id;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = person.name;
        const awards = document.createElement('span');
        awards.textContent = person.awards
          .filter(([, code]) => prize.value === 'all' || code === prize.value)
          .map(([year, code]) => year + ' ' + prizes[code]).join(' · ');
        li.append(link, awards);
        list.append(li);
      }
      detail.append(list);
      panel.scrollTop = 0;
    }

    function draw() {
      const code = prize.value;
      // Count each person once even if two of their awards match the current category.
      const selectPeople = (people) => people.filter((p) => code === 'all' || p.awards.some((a) => a[1] === code));
      visible.clear();
      const rows = [];
      let mapped = 0;
      for (const point of places) {
        const people = selectPeople(roster.places[point.id]);
        if (!people.length) continue;
        mapped += people.length;
        const label = point.properties.__viz.label;
        visible.set(point.id, { point, people });
        rows.push({ ...point, properties: { __viz: { label, value: people.length } } });
      }
      const unlocated = selectPeople(roster.unlocated);
      rows.sort((a, b) => b.properties.__viz.value - a.properties.__viz.value
        || a.properties.__viz.label.localeCompare(b.properties.__viz.label, 'zh-CN'));
      birthplace.replaceChildren(new Option('全部 ' + rows.length + ' 个地点', ''));
      for (const row of rows) {
        const { label, value } = row.properties.__viz;
        birthplace.add(new Option(label + ' · ' + value + ' 人', row.id));
      }
      if (unlocated.length) {
        visible.set('unknown', { people: unlocated });
        birthplace.add(new Option('缺少坐标 · ' + unlocated.length + ' 人', 'unknown'));
      }
      for (const layer of groups) {
        const { min = 1, max = Infinity } = layer.options.filter;
        const matches = rows.filter((row) => {
          const n = row.properties.__viz.value;
          return n >= min && n <= max;
        });
        if (matches.length) layer.setData(matches.reverse());
        layer.setVisible(matches.length > 0);
      }
      const cities = rows.map((row) => row.properties.__viz.label).filter((name) => labelCities.has(name));
      globe.setLabels({ cities, mode: cities.length ? 'cities' : 'none' });
      get('.number').textContent = (mapped + unlocated.length).toLocaleString('zh-CN');
      get('.measure').textContent = '位个人获奖者';
      get('.note').textContent = '已标出 ' + mapped + ' 人，' + unlocated.length + ' 人缺少出生地坐标。';
      choose('', false);
      report({ prize: code });
    }
    for (const layer of groups) layer.onPick = (row) => choose(row.id, false);
    prize.onchange = () => {
      const hadPlace = Boolean(birthplace.value);
      draw();
      if (hadPlace) resetView();
    };
    birthplace.onchange = () => {
      choose(birthplace.value, true);
      if (!birthplace.value) resetView();
    };
    draw();
  }

  get('#globe').addEventListener('mapdataflow:ready', ({ detail: { globe, resetView } }) => {
    get('.panel:is(.night, .population, .urban, .nobel) ~ .place-mode')?.remove();
    get('.panel:is(.night, .routes, .population, .urban, .nobel) .actions')?.remove();
    if (globe.getLayer('flight')) flights(globe.getLayer('flight'));
    else if (globe.getLayer('nobel-one')) nobel(globe, resetView);
    else if (globe.getLayer('night-cores')) nightLights(globe).catch((error) => {
      console.error('Night lights', error);
      get('.description').textContent = '夜光数据加载不完整，当前仅展示最亮的采样点。';
    });
    else if (globe.getLayer('heat-surface')) cities(globe).catch(() => {
      get('.description').textContent = '历史数据未能加载，当前仅展示 2000 年数据。';
    });
    else if (globe.getLayer('population-regions')) population(globe).catch((error) => {
      console.error('Population grid', error);
      get('.eyebrow').textContent = '世界银行   /   2024 年';
      get('.description').textContent = '人口网格未能加载，点选陆地仍可查看各国和地区的人口总量。';
    });
  }, { once: true });
})();
