import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../examples/', import.meta.url));
const origin = 'https://gallery.test';
const entry = origin + '/projects/mapdataflow';

// Exercise the real gallery and frame bridge under the portfolio's sandbox.
// Substitute a tiny ready document for the WebGL engine, without opening a server.
async function attachGallery(page) {
  const html = (await readFile(join(root, 'index.html'), 'utf8'))
    .replace('<head>', '<head><base href="/mapdataflow-demos/">');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/projects/mapdataflow') {
      return route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
    }
    const file = url.pathname.replace(/^\/mapdataflow-demos\//, '');
    if (/^maps\/[a-z-]+\.html$/.test(file)) {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': "sandbox allow-scripts; frame-ancestors 'self'" },
        body: `<html data-demo-kind="map-demo"><head><script src="../js/demo-frame.js"></script></head>
          <body data-map-ready="true"><p id="status"></p>
          <button onclick="document.dispatchEvent(new CustomEvent('mapdataflow:filter',
            {detail:{time:'08',layer:'heatmap',unknown:'ignored'}}))">早间热力图</button></body></html>`,
      });
    }
    if (!/^(js|css|assets)\//.test(file)) return route.abort();
    return route.fulfill({ path: join(root, file) });
  });
}

test('gallery navigation, sandboxed filters, history and responsive drawer', { timeout: 45000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.MAPDATAFLOW_CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await attachGallery(page);
    const tabs = page.getByRole('tab');
    const drawer = page.locator('#drawer-toggle');
    const directory = page.locator('#directory');
    const cards = page.getByRole('tabpanel').locator('.case');
    const checkCaptions = async () => {
      assert.ok(await cards.evaluateAll((links) => links.every((link) => {
        const cover = link.querySelector('.case-cover').getBoundingClientRect();
        const text = link.querySelector('strong');
        const title = text.getBoundingClientRect();
        return cover.width > 180 && title.height > 12 && text.scrollWidth <= text.clientWidth &&
          title.left > cover.left && title.left - cover.left <= 16 && title.right < cover.right &&
          title.top > cover.top + cover.height / 2 && title.bottom < cover.bottom &&
          cover.bottom - title.bottom <= 12;
      })), 'each title fits inside the lower-left corner of its preview');
    };
    const checkHandle = async () => {
      const rail = await directory.boundingBox();
      const button = await drawer.boundingBox();
      assert.ok(button.x <= rail.x + rail.width && button.x + button.width > rail.x + rail.width);
      assert.ok(Math.abs(button.y + button.height / 2 - rail.y - rail.height / 2) < 1);
    };
    const settings = page.locator('#settings');
    const tools = page.locator('#tools');
    const expectTools = async (open) => {
      assert.equal(await tools.isVisible(), open);
      assert.equal(await settings.getAttribute('aria-expanded'), String(open));
    };
    const checkSlider = async () => {
      const offset = await page.getByRole('tablist').evaluate((bar) => {
        const active = bar.querySelector('[aria-selected="true"]').getBoundingClientRect();
        const highlight = getComputedStyle(bar, '::before');
        const shift = highlight.transform === 'none' ? 0 : new DOMMatrix(highlight.transform).m41;
        const left = bar.getBoundingClientRect().left + bar.clientLeft + parseFloat(highlight.left) + shift;
        return Math.max(Math.abs(left - active.left), Math.abs(parseFloat(highlight.width) - active.width));
      });
      assert.ok(offset < 1, 'selection should follow the active tab');
    };
    const ready = async (name) => {
      await page.locator('iframe:not([inert])').waitFor();
      assert.equal(await page.locator('iframe').count(), 1);
      assert.equal(await page.locator('.case[aria-current]').count(), 1);
      assert.equal(await page.locator('.case[aria-current]').getAttribute('data-id'), name);
      assert.equal(new URL(await page.locator('#open-map').getAttribute('href')).pathname,
        '/mapdataflow-demos/maps/' + name + '.html');
    };
    await page.goto(entry);
    await ready('globe-flights');
    assert.deepEqual(await tabs.allTextContents(), ['地图可视化', '地球可视化', '场景叙事']);
    assert.equal(await cards.count(), 5);
    await checkSlider();
    assert.equal(await page.locator('#directory h2, #total, .directory-head').count(), 0);
    assert.ok(await page.locator('#directory').getAttribute('aria-label'));
    await expectTools(false);
    await settings.click();
    await expectTools(true);
    assert.equal(await tools.locator('svg').count(), 4);
    await page.keyboard.press('Escape');
    await expectTools(false);
    assert.equal(await drawer.getAttribute('aria-expanded'), 'true');
    await settings.click();
    await settings.click();
    await expectTools(false);
    await checkCaptions();
    await settings.click();
    await tabs.first().click();
    await expectTools(false);
    await ready('cities');
    await checkSlider();
    assert.equal(await cards.count(), 7);
    assert.equal(await cards.first().getAttribute('data-id'), 'cities');
    await checkCaptions();
    await page.locator('#map-cases [data-id="taxis"]').click();
    await ready('taxis');
    await settings.click();
    await page.frameLocator('iframe').getByRole('button').click();
    await expectTools(false);
    await page.waitForURL(entry + '?case=taxis&time=08&layer=heatmap');
    const before = page.frames()[1];
    const expanded = await page.locator('iframe').boundingBox();
    await checkHandle();
    await drawer.click();
    assert.equal(await drawer.getAttribute('aria-expanded'), 'false');
    await checkHandle();
    const narrow = await directory.boundingBox();
    const resized = await page.locator('iframe').boundingBox();
    assert.ok(narrow.width > 42 && narrow.width < 100);
    assert.ok(resized.width > expanded.width && resized.x >= narrow.x + narrow.width - 1);
    assert.equal(await directory.isVisible(), true);
    assert.equal(await cards.count(), 7);
    assert.equal(page.frames()[1], before, 'narrow mode must retain the interactive view');
    assert.ok(page.url().endsWith('time=08&layer=heatmap'));
    await page.keyboard.press('Tab');
    assert.equal(await cards.first().evaluate((card) => card === document.activeElement), true);
    assert.equal(await page.locator('#case-hint').innerText(), '百万城市的半个世纪');
    await drawer.click();
    assert.equal(page.frames()[1], before, 'the drawer must not recreate the interactive view');
    await drawer.click();
    const top = await tabs.first().boundingBox();
    await cards.last().hover();
    assert.equal(await page.locator('#case-hint').innerText(), await cards.last().textContent());
    await cards.last().click();
    await ready('highways');
    assert.equal(await drawer.getAttribute('aria-expanded'), 'false');
    await drawer.click();
    const active = await cards.last().boundingBox();
    assert.ok(active.y + active.height <= 900, 'the chosen case stays in view when expanded');
    assert.deepEqual(await tabs.first().boundingBox(), top);
    await page.goBack();
    await ready('taxis');
    assert.ok(page.url().endsWith('time=08&layer=heatmap'));
    await tabs.first().press('End');
    await ready('mountain-flyover');
    await checkSlider();
    assert.equal(await cards.count(), 3);
    await checkCaptions();
    await tabs.last().press('ArrowRight');
    await ready('taxis');
    assert.ok(page.url().endsWith('time=08&layer=heatmap'));
    await settings.press('ArrowDown');
    await expectTools(true);
    await page.locator('#guide:focus').press('Enter');
    await expectTools(false);
    assert.equal(await page.locator('dialog h2').innerText(), '新加坡的出租车');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#settings:focus').count(), 1);
    assert.equal(await drawer.getAttribute('aria-expanded'), 'true');

    await page.goto(entry + '?case=globe-cities&year=1975&layer=bubble');
    await ready('globe-cities');
    await tabs.first().click();
    await ready('cities');
    assert.equal(page.url(), entry + '?case=cities&year=1975');
    await tabs.nth(1).click();
    await ready('globe-cities');
    assert.equal(page.url(), entry + '?case=globe-cities&year=1975&layer=bubble');
    for (const light of ['64', '255']) {
      await page.goto(entry + '?case=globe-lights&light=' + light);
      await ready('globe-lights');
      assert.equal(page.url(), entry + '?case=globe-lights');
      assert.equal(new URL(await page.locator('#open-map').getAttribute('href')).search, '');
    }
    const stormFilters = 'year=2024&storm=2024244N09137';
    await page.goto(entry + '?case=storms&' + stormFilters);
    await ready('storms');
    assert.equal(page.url(), entry + '?case=storms&' + stormFilters);
    assert.equal(new URL(await page.locator('#open-map').getAttribute('href')).search, '?' + stormFilters);

    await page.goto(entry + '?case=globe-earthquakes&layer=combined');
    await ready('globe-nobel');
    assert.equal(page.url(), entry + '?case=globe-nobel');
    await page.goto(entry + '?case=globe-nobel&prize=chemistry&unused=value');
    await ready('globe-nobel');
    assert.equal(page.url(), entry + '?case=globe-nobel&prize=chemistry');
    await page.goto(entry + '?case=globe-nobel&prize=unknown');
    await ready('globe-nobel');
    assert.equal(page.url(), entry + '?case=globe-nobel');
    assert.equal(await page.locator('html').getAttribute('data-tone'), 'light');
    for (const [width, height] of [[990, 860], [844, 390], [390, 844], [320, 660]]) {
      await page.setViewportSize({ width, height });
      await page.locator('body.folded').waitFor({ state: 'attached' });
      assert.equal(await directory.isVisible(), width > 600);
      if (width > 600) await checkHandle();
      else assert.equal((await page.locator('iframe').boundingBox()).width, width);
      await checkSlider();
      await settings.click();
      await expectTools(true);
      const widths = await page.locator('header, .tabs, .brand, .tools, #settings, #drawer-toggle').evaluateAll(
        (nodes) => nodes.filter((node) => node.offsetWidth).map((node) => node.getBoundingClientRect().right)
      );
      assert.ok(Math.max(...widths) <= width, 'header overflow at ' + width);
      await drawer.click();
      await expectTools(false);
      assert.equal(await drawer.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('main[inert]').count(), 1);
      await checkHandle();
      await checkCaptions();
      await page.keyboard.press('Escape');
      assert.equal(await drawer.getAttribute('aria-expanded'), 'false');
    }
    await drawer.click();
    await page.locator('#globe-cases [data-id="globe-lights"] + [data-id="globe-countries"]').click();
    await ready('globe-countries');
    assert.equal(await drawer.getAttribute('aria-expanded'), 'false');
    await page.goto(entry + '?case=unknown');
    await ready('globe-flights');
    assert.equal(await drawer.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
