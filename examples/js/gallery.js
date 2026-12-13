// A single active document keeps independent examples and WebGL resources isolated.
const $ = (id) => document.getElementById(id);
const catalog = JSON.parse($('catalog').textContent);
const mobile = matchMedia('(max-width: 990px)');
const cards = new Map([...document.querySelectorAll('.case')].map((node) => [node.dataset.id, node]));
const entries = new Map();
for (const topic of Object.values(catalog.topics)) {
  for (const [id, view] of Object.entries(topic.views)) {
    const category = catalog.categories.find((group) => group.cases.includes(id));
    entries.set(id, { id, view, topic, category, card: cards.get(id) });
  }
}

const flightOptions = { region: ['all', 'asia', 'europe', 'africa', 'oceania'] };
const cityYears = ['2000', '1975', '1950'];
const filters = {
  cities: { year: cityYears },
  'globe-cities': { year: cityYears, layer: ['surface', 'bubble'] },
  flights: flightOptions,
  'globe-flights': flightOptions,
  storms: { year: ['all', '2023', '2024', '2025'] },
  'globe-nobel': { prize: ['all', 'physics', 'chemistry', 'medicine', 'literature', 'peace', 'economics'] },
  taxis: { time: ['20', '08', '14'], layer: ['glow', 'heatmap', 'points'] },
  highways: { year: ['2015', '2010', '2005', '2000', '1995', '1990'] },
};
function selection(id, input) {
  const values = new URLSearchParams();
  for (const [name, allowed] of Object.entries(filters[id] || {})) {
    const value = input.get(name);
    if (allowed.includes(value) && value !== allowed[0]) values.set(name, value);
  }
  if (id === 'storms' && /^20(?:23|24|25)\d{3}[NS]\d{5}$/.test(input.get('storm'))) {
    values.set('storm', input.get('storm'));
  }
  return values;
}

const visits = new Map();
let current, params, timeout, noticeTimer, retrying;
let frame = document.querySelector('iframe');
function notify(message) {
  const toast = document.querySelector('.toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { toast.hidden = true; }, 2600);
}

const directory = $('directory');
const toggle = $('drawer-toggle');
const hint = $('case-hint');
const isFolded = () => document.body.classList.contains('folded');

function reveal() {
  current?.card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function hideHint() {
  hint.hidden = true;
}
function showHint(card) {
  if (!isFolded()) return;
  const box = card.getBoundingClientRect();
  const rail = directory.getBoundingClientRect();
  hint.textContent = card.querySelector('strong').textContent;
  hint.style.top = Math.max(20, Math.min(rail.height - 20, box.top + box.height / 2 - rail.top)) + 'px';
  hint.hidden = false;
}
directory.addEventListener('scroll', hideHint, true);
window.addEventListener('resize', () => {
  hideHint();
  if (directory.contains(document.activeElement) && getComputedStyle(directory).visibility === 'hidden') {
    toggle.focus({ preventScroll: true });
  }
});

function showDirectory(open) {
  hideHint();
  document.body.classList.toggle('folded', !open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? '收起目录' : '展开目录');
  toggle.title = toggle.getAttribute('aria-label');
  if (!open && directory.contains(document.activeElement)) toggle.focus({ preventScroll: true });
  $('scrim').hidden = !(open && mobile.matches);
  document.querySelector('main').inert = open && mobile.matches;
  reveal();
}
toggle.onclick = () => showDirectory(isFolded());
// Recheck the selected card once the changing thumbnail widths have settled.
directory.parentElement.addEventListener('transitionend', (event) => {
  if (event.target === directory.parentElement && event.propertyName === 'width') reveal();
});
$('scrim').onclick = () => showDirectory(false);
mobile.addEventListener('change', () => showDirectory(!mobile.matches));
const settings = $('settings');
const tools = $('tools');
function showTools(open) {
  if (tools.hidden === !open) return;
  settings.setAttribute('aria-expanded', String(open));
  if (!open && tools.contains(document.activeElement)) settings.focus({ preventScroll: true });
  tools.hidden = !open;
}
settings.onclick = () => showTools(tools.hidden);
settings.onkeydown = (event) => {
  if (event.key !== 'ArrowDown') return;
  event.preventDefault();
  showTools(true);
  $('guide').focus();
};
function dismissOutside(event) {
  if (!settings.parentElement.contains(event.target)) showTools(false);
}
document.addEventListener('pointerdown', dismissOutside);
document.addEventListener('focusin', dismissOutside);
// Pointer events on the interactive iframe stay inside its own document.
window.addEventListener('blur', () => showTools(false));
tools.addEventListener('click', (event) => {
  if (event.target.closest('button, a')) showTools(false);
}, true);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || $('details').open) return;
  if (!tools.hidden) showTools(false);
  else if (!hint.hidden) hideHint();
  else if (!isFolded()) showDirectory(false);
});

function syncLocation(method) {
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('case', current.id);
  for (const [key, value] of params) url.searchParams.set(key, value);
  const standalone = new URL(current.card.href);
  standalone.search = params.toString();
  $('open-map').href = standalone;
  visits.set(current.category.id, { id: current.id, params });
  const light = current.view.tone === 'light';
  document.documentElement.dataset.tone = light ? 'light' : 'dark';
  document.documentElement.dataset.category = current.category.id;
  document.querySelector('meta[name="theme-color"]').content = light ? '#f4f8fe' : '#071320';
  if (method && url.href !== location.href) history[method](null, '', url);
}

function showPoster(error) {
  $('poster').hidden = false;
  $('progress').textContent = error || '正在加载交互视图…';
  $('retry').hidden = !error;
  frame.inert = true;
}
function loadView(retry = false) {
  clearTimeout(timeout);
  retrying = retry;
  $('preview-title').textContent = current.view.title;
  $('preview-summary').textContent = current.topic.summary;
  $('cover').src = current.card.querySelector('img').src;
  const url = new URL($('open-map').href);
  url.searchParams.set('embed', 'gallery');
  const next = frame.cloneNode(false);
  next.title = current.view.title + ' · 交互视图';
  next.src = url.href;
  frame.replaceWith(next);
  frame = next;
  showPoster();
  if (retry) $('progress').textContent = '正在重试加载…';
  else if (current.id === 'mountain-flyover') $('progress').textContent = '正在加载高程和卫星影像…';
  timeout = setTimeout(() => showPoster('加载较慢，暂时显示预览图'), 20000);
}
$('retry').onclick = () => loadView();
window.addEventListener('message', (event) => {
  // On the portfolio the CSP-sandboxed child has a null origin. Check the exact window too.
  if (event.source !== frame.contentWindow || ![location.origin, 'null'].includes(event.origin)) return;
  const info = event.data;
  if (!info || info.caseId !== current.id) return;
  if (info.type === 'mapdataflow:ready') {
    clearTimeout(timeout);
    $('poster').hidden = true;
    frame.inert = false;
  } else if (info.type === 'mapdataflow:failed') {
    clearTimeout(timeout);
    if (!retrying && current.id === 'mountain-flyover') {
      retrying = true;
      $('progress').textContent = '正在重新连接地形服务…';
      timeout = setTimeout(() => loadView(true), 1200);
    } else showPoster('交互视图加载失败，当前为预览图');
  } else if (info.type === 'mapdataflow:filter' && typeof info.query === 'string') {
    params = selection(current.id, new URLSearchParams(info.query));
    syncLocation('replaceState');
  }
});

function select(id, input = new URLSearchParams(), method = 'pushState') {
  const item = entries.get(id);
  if (!item) return;
  const nextParams = selection(id, input);
  const changed = current !== item || String(params) !== String(nextParams);
  current?.card.removeAttribute('aria-current');
  current = item;
  params = nextParams;
  for (const group of catalog.categories) {
    const selected = current.category === group;
    const tab = $(group.id + '-tab');
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(group.id + '-cases').hidden = !selected;
  }
  showTools(false);
  hideHint();
  directory.setAttribute('aria-label', item.category.heading);
  item.card.setAttribute('aria-current', 'true');
  document.title = item.view.title + ' · MapDataFlow';
  syncLocation(method);
  if (changed) loadView();
  reveal();
}
function fromLocation() {
  const input = new URLSearchParams(location.search);
  const requested = input.get('case') === 'globe-earthquakes' ? 'globe-nobel' : input.get('case');
  const valid = entries.has(requested);
  select(valid ? requested : catalog.default, input, requested ? 'replaceState' : null);
  if (requested && !valid) {
    showDirectory(true);
    notify('未找到该案例，请从目录选择。');
  }
}
window.addEventListener('popstate', () => {
  $('details').close();
  fromLocation();
});

function chooseTab(group) {
  if (current.category === group) {
    if (isFolded()) showDirectory(true);
    return;
  }
  const previous = visits.get(group.id);
  // Follow paired views without passing unrelated filters (e.g. highway years).
  const cities = ['cities', 'globe-cities'].includes(current.id);
  const parallel = (cities || params.has('region')) &&
    group.cases.find((id) => entries.get(id).topic === current.topic);
  if (parallel && cities) {
    const paired = new URLSearchParams(params);
    if (previous?.id === parallel && previous.params.has('layer')) paired.set('layer', previous.params.get('layer'));
    select(parallel, paired);
  } else if (parallel && (!previous || previous.id === parallel)) select(parallel, params);
  else select(previous?.id || group.cases[0], previous?.params);
}
const groups = catalog.categories;
groups.forEach((group, index) => {
  const tab = $(group.id + '-tab');
  tab.onclick = () => chooseTab(group);
  tab.onkeydown = (event) => {
    const position = {
      ArrowRight: (index + 1) % groups.length,
      ArrowLeft: (index + groups.length - 1) % groups.length,
      Home: 0,
      End: groups.length - 1,
    }[event.key];
    if (position === undefined) return;
    event.preventDefault();
    $(groups[position].id + '-tab').focus();
    chooseTab(groups[position]);
  };
});
for (const [id, card] of cards) {
  card.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') showHint(card);
  });
  card.addEventListener('pointerleave', hideHint);
  card.addEventListener('focus', () => {
    if (card.matches(':focus-visible')) showHint(card);
  });
  card.addEventListener('blur', hideHint);
  card.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (current.id !== id) select(id);
    if (mobile.matches && !isFolded()) showDirectory(false);
  });
}

async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    window.prompt('请复制以下内容', value);
    return false;
  }
}
$('share').onclick = async () => {
  const url = new URL(location.pathname, location.href);
  url.searchParams.set('case', current.id);
  for (const [key, value] of params) url.searchParams.set(key, value);
  if (await copy(url.href)) notify('已复制当前案例链接');
};
const full = $('fullscreen');
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else return window.open($('open-map').href, '_blank', 'noopener');
  } catch {
    notify('当前浏览器未允许全屏，可单独打开案例');
  }
};
document.addEventListener('fullscreenchange', () => {
  const active = !!document.fullscreenElement;
  full.querySelector('span').textContent = active ? '退出全屏' : '全屏展示';
  full.querySelector('use').setAttribute('href', 'assets/icons.svg#' + (active ? 'exit' : 'screen'));
});

$('guide').onclick = () => {
  const { view, topic } = current;
  $('guide-title').textContent = view.title;
  $('guide-summary').textContent = topic.summary;
  $('guide-fields').textContent = topic.fields;
  $('guide-layers').textContent = view.layers;
  $('guide-source').textContent = topic.source;
  $('instruction').textContent = '使用 MapDataFlow。' + view.prompt + '标明数据日期与来源。';
  $('guide-status').textContent = '';
  $('downloads').replaceChildren();
  for (const file of [topic.data, topic.extraData].filter(Boolean)) {
    const link = document.createElement('a');
    link.href = 'data/' + file;
    link.download = file;
    link.textContent = '下载 ' + file.split('.').at(-1).toUpperCase();
    $('downloads').append(link);
  }
  const sources = document.createElement('a');
  sources.textContent = '数据说明';
  sources.href = 'SOURCES.md';
  sources.target = '_blank';
  sources.rel = 'noopener';
  $('downloads').append(sources);
  $('details').showModal();
};
$('close-guide').onclick = () => $('details').close();
$('copy-prompt').onclick = async () => {
  if (await copy($('instruction').textContent)) $('guide-status').textContent = '已复制提示词';
};
showDirectory(!mobile.matches);
fromLocation();
