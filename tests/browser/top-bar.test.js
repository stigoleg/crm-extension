'use strict';

/* What the panel puts in ServiceNow's top bar must stay clear of the search
 * field, wherever that starts. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { CRM, record, useExtension } = require('./crm');

const { captureClipboard, openPage, panelWith, worker } = useExtension(test);

const moveSearch = (page, left) => page.evaluate((value) => {
  document.documentElement.style.setProperty('--search-left', value);
}, left);

/* What is visible to the right of the main button, and how far each part is
 * from the search field. A negative distance is an overlap. */
const besideButtons = (page) => page.evaluate(() => {
  const search = document.querySelector('macroponent-crm').shadowRoot
    .querySelector('crm-header').shadowRoot.querySelector('.search').getBoundingClientRect();
  return Array.from(document.querySelectorAll('.sncrm-fact, .sncrm-more, .sncrm-status, .sncrm-presets'))
    .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.offsetWidth && el.innerText.trim())
    .map((el) => ({ text: el.innerText.replace(/\s+/g, ' '), gap: Math.round(search.left - el.getBoundingClientRect().right) }));
});

const assertClear = (parts, where) => {
  for (const { text, gap } of parts) assert.ok(gap >= 8, `${where}: "${text}" is ${gap} px from the search field`);
};

test('stage and an overdue date both fit before the search field', async () => {
  const page = await openPage(record('c'));
  await panelWith(page, 'Ferry bid');
  await page.locator('.sncrm-btn-toggle').click();
  const parts = await besideButtons(page);
  assertClear(parts, 'at 1440 px');
  assert.equal(parts.length, 2);
  assert.match(parts[0].text, /^Stage Abandoned by Us$/);
  assert.match(parts[1].text, /^Due Date 31\.10\.2024 overdue \d+ days$/);
});

test('key facts give way as the search field comes closer, and stay reachable', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  await page.locator('.sncrm-btn-toggle').click();
  const shownAt = {};
  for (const left of [1000, 900, 800, 720, 680, 640, 600, 560, 520, 480, 450]) {
    await moveSearch(page, `${left}px`);
    await page.waitForTimeout(60); // the field's new size is reported with the next frame
    const parts = await besideButtons(page);
    assertClear(parts, `search at ${left} px`);
    shownAt[left] = parts.map(({ text }) => text);
  }
  assert.equal(shownAt[1000].length, 3);
  assert.deepEqual(shownAt[720], ['Stage Proposal', 'APPS Status Active', '+1']);
  assert.deepEqual(shownAt[640], ['Stage Proposal', '+2']);
  assert.deepEqual(shownAt[520], ['+3']);
  assert.deepEqual(shownAt[450], [], 'nothing fits here');

  await moveSearch(page, '520px');
  const more = page.locator('.sncrm-more');
  await more.waitFor();
  assert.match(await more.getAttribute('title'), /^Stage: Proposal\nAPPS Status: Active\nDue Date 01\.02\.2020: overdue \d+ days$/);
  assert.deepEqual(page.errors, []);
});

test('the "+2" button lists the facts that did not fit', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  await page.locator('.sncrm-btn-toggle').click();
  await moveSearch(page, '640px');
  const more = page.locator('.sncrm-more');
  await more.filter({ hasText: '+2' }).waitFor();
  const listed = () => page.locator('.sncrm-more-list').evaluate((list) => (
    list.checkVisibility() ? Array.from(list.children, (fact) => fact.innerText.replace(/\s+/g, ' ')) : null
  ));
  assert.equal(await listed(), null, 'closed at first');

  await more.click();
  const [status, due, ...others] = await listed();
  assert.equal(status, 'APPS Status Active');
  assert.match(due, /^Due Date 01\.02\.2020 overdue \d+ days$/);
  assert.deepEqual(others, []);
  assert.equal(await page.locator('.sncrm-body').isVisible(), false, 'the overview stays closed');
  const place = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const list = box('.sncrm-more-list');
    const top = document.elementFromPoint(list.left + list.width / 2, list.top + list.height / 2);
    return { top: list.top, indent: list.left - box('.sncrm-more').left, onTop: !!top.closest('.sncrm-more-list') };
  });
  assert.ok(place.top >= 55, `starts at ${place.top} px, on ServiceNow's bar`);
  assert.equal(place.indent, 0, 'right below its button');
  assert.equal(place.onTop, true, 'nothing covers it');

  // It keeps up with the room there is, without closing.
  await moveSearch(page, '520px');
  await more.filter({ hasText: '+3' }).waitFor();
  assert.equal((await listed()).length, 3);
  assert.equal(await more.evaluate((el) => el === document.activeElement), true, 'the button keeps the focus');

  // Every usual way to close a menu.
  await page.keyboard.press('Escape');
  assert.equal(await listed(), null, 'Escape');
  await page.keyboard.press('Enter');
  assert.equal((await listed()).length, 3);
  await more.click();
  assert.equal(await listed(), null, 'a second click');
  await more.click();
  await page.mouse.click(900, 600);
  assert.equal(await listed(), null, 'a click on the page');

  // Nothing is left to list once everything fits, or the overview is open.
  await more.click();
  await moveSearch(page, '1000px');
  await more.waitFor({ state: 'hidden' });
  assert.equal(await listed(), null, 'all facts fit');
  await moveSearch(page, '640px');
  await more.click();
  await page.locator('.sncrm-btn-toggle').press('Enter');
  assert.equal(await page.locator('.sncrm-body').isVisible(), true);
  assert.equal(await listed(), null, 'the overview is open');
  assert.deepEqual(page.errors, []);
});

test('key facts follow the size of the window', async () => {
  const page = await openPage(record('a'));
  await moveSearch(page, 'calc(50vw - 240px)');
  await panelWith(page, 'Harbour bid');
  await page.locator('.sncrm-btn-toggle').click();
  const counts = [];
  for (const width of [2200, 1920, 1728, 1512, 1440, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(60);
    const parts = await besideButtons(page);
    assertClear(parts, `${width} px wide`);
    counts.push(parts.length);
  }
  assert.equal(counts[0], 3);
});

test('key facts give way when the search field grows while it is used', async () => {
  const page = await openPage(record('c'));
  await panelWith(page, 'Ferry bid');
  await page.locator('.sncrm-btn-toggle').click();
  await page.evaluate(() => {
    const root = document.querySelector('macroponent-crm').shadowRoot.querySelector('crm-header').shadowRoot;
    root.append(Object.assign(document.createElement('style'), {
      textContent: '.search { transition: left 150ms } .search:focus-within { left: 580px }'
    }));
    root.querySelector('input').focus();
  });
  await page.waitForTimeout(400);
  const parts = await besideButtons(page);
  assertClear(parts, 'search in use');
  assert.deepEqual(parts.map(({ text }) => text), ['+2']);
});

test('messages and the layout menu stay clear of the search field too', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const copy = page.locator('.sncrm-header button', { hasText: 'Copy' });
  const status = page.locator('.sncrm-status');
  await captureClipboard(page);
  for (const collapsed of [false, true]) {
    if (collapsed) await page.locator('.sncrm-btn-toggle').click();
    await copy.click();
    await status.filter({ hasText: 'Overview copied' }).waitFor();
    const parts = await besideButtons(page);
    assert.deepEqual(parts.map(({ text }) => text), ['Overview copied'], 'the message takes the place of the rest');
    assertClear(parts, collapsed ? 'collapsed' : 'expanded');
  }

  await (await worker()).evaluate((names) => chrome.storage.sync.set(Object.fromEntries(names.map((name, i) => (
    [`sncrm.preset.v1.test${i}`, { name, order: i, columns: 3, items: ['account:1'] }]
  )))), ['A layout with quite a long name', 'Short']);
  await page.reload();
  await panelWith(page, 'Harbour bid');
  await page.locator('.sncrm-presets').waitFor();
  for (const left of [720, 600, 550]) {
    await moveSearch(page, `${left}px`);
    await page.waitForTimeout(60);
    const parts = await besideButtons(page);
    assert.equal(parts.length, 1, `the menu must show with the search at ${left} px`);
    assertClear(parts, `search at ${left} px`);
  }
  await moveSearch(page, '480px');
  await page.waitForTimeout(60);
  assert.deepEqual(await besideButtons(page), [], 'too narrow to be of use');
});

test('only what can be seen in the bar ends the free space', async () => {
  const page = await openPage(record('c'));
  await panelWith(page, 'Ferry bid');
  await page.locator('.sncrm-btn-toggle').click();
  // Invisible sections, and one in the bar's own colour, around the search.
  await page.evaluate(() => {
    const bar = document.querySelector('macroponent-crm').shadowRoot.querySelector('crm-header').shadowRoot.querySelector('.top');
    const zone = (left, background) => {
      const div = document.createElement('div');
      div.style.cssText = `position: absolute; left: ${left}px; right: 0; top: 0; bottom: 0; border-bottom: 1px solid #ddd; background: ${background}`;
      return div;
    };
    const inner = zone(20, '#fff');
    inner.append(bar.querySelector('.search'));
    // Nothing but a border, in black, which must not be taken for "no colour".
    inner.firstChild.style.cssText = 'left: calc(var(--search-left, 720px) - 480px); border-color: #000';
    inner.firstChild.replaceChildren();
    const outer = zone(460, 'transparent');
    outer.append(inner);
    bar.append(outer);
  });
  await page.setViewportSize({ width: 1430, height: 900 });
  await page.waitForTimeout(400);
  const all = await besideButtons(page);
  assertClear(all, 'in sections');
  assert.equal(all.length, 2, 'the sections themselves are not in the way');

  // An open dialog hides the bar for a while. It must not look free.
  await page.evaluate(() => {
    const dialog = document.createElement('div');
    dialog.style.cssText = 'position: fixed; inset: 0; z-index: 9; background: rgba(0, 0, 0, 0.4)';
    document.body.append(dialog);
  });
  await moveSearch(page, '640px');
  await page.setViewportSize({ width: 1420, height: 900 });
  await page.waitForTimeout(400);
  const behind = await besideButtons(page);
  assertClear(behind, 'behind a dialog');
  assert.deepEqual(behind.map(({ text }) => text), ['Stage Abandoned by Us', '+1']);

  // Plain text counts as well.
  await page.evaluate(() => {
    const bar = document.querySelector('macroponent-crm').shadowRoot.querySelector('crm-header').shadowRoot.querySelector('.top');
    bar.insertAdjacentHTML('beforeend', '<div style="position: absolute; inset: 0; padding: 16px 0 0 600px">Environment: test</div>');
  });
  await page.setViewportSize({ width: 1410, height: 900 });
  await page.waitForTimeout(400);
  const right = await page.locator('.sncrm-beside').evaluate((el) => el.getBoundingClientRect().right);
  assert.ok(right <= 592, `ends at ${right} px, on the text`);
});

test('leaving a record stops watching the search field', async () => {
  const page = await openPage(`${CRM}/list`);
  await page.bringToFront();
  // Counts the extension's live observers on the search field, in its own world.
  await (await worker()).evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const live = new Set();
        const report = () => { document.documentElement.dataset.watching = live.size; };
        const Native = ResizeObserver;
        self.ResizeObserver = class extends Native {
          observe(el, options) {
            if (el.closest('.search')) live.add(this);
            report();
            super.observe(el, options);
          }
          disconnect() {
            live.delete(this);
            report();
            super.disconnect();
          }
        };
        report();
      }
    });
  });
  const watching = () => page.evaluate(() => Number(document.documentElement.dataset.watching));
  for (const id of ['a', 'c', 'a']) {
    await page.evaluate((url) => window.go(url), record(id));
    await page.waitForFunction(() => document.querySelector('.sncrm-fact'));
    assert.equal(await watching(), 1, 'one panel, one observer');
    await page.evaluate((url) => window.go(url), `${CRM}/list`);
    await page.waitForFunction(() => !document.getElementById('sncrm-overview-panel'));
    assert.equal(await watching(), 0, 'the observer kept the removed panel alive');
  }
});
