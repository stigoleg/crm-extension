'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openRecord, recordHtml, RECORD_B, recordUrl, SETTINGS } = require('./helpers/page');

/* Counts how often the content script walks the record looking for fields. */
function countScopeChecks(page) {
  let count = 0;
  const original = page.window.SNCRM.extractors.deepQueryAll;
  assert.equal(typeof original, 'function');
  const body = page.document.body;
  const native = Object.getOwnPropertyDescriptor(page.window.Element.prototype, 'firstElementChild')
    || Object.getOwnPropertyDescriptor(page.window.Document.prototype, 'firstElementChild');
  Object.defineProperty(body, 'firstElementChild', {
    configurable: true,
    get() { count += 1; return native.get.call(this); }
  });
  return () => count;
}

test('waiting for a record polls at the configured interval, not on every idle moment', async () => {
  const page = openRecord({ body: '<div id="record"></div>' });
  await page.tick(100);
  const checks = countScopeChecks(page);
  await page.tick(5000);
  assert.equal(page.state(), 'waiting');
  assert.ok(checks() >= 5 && checks() <= 12, `expected about 10 checks in 5 s, got ${checks()}`);
  page.close();
});

test('a record that never appears is retried slowly', async () => {
  const page = openRecord({ body: '<div id="record"></div>' });
  await page.tick(32000);
  assert.equal(page.state(), 'degraded');
  const checks = countScopeChecks(page);
  await page.tick(20000);
  assert.ok(checks() <= 5, `expected at most 5 checks in 20 s, got ${checks()}`);
  page.close();
});

test('constant page changes cannot postpone a refresh forever', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage') } });
  await page.tick(1500);
  assert.equal(page.state(), 'mounted');
  page.$('[name="stage"]').textContent = 'Won';
  for (let i = 0; i < 25; i++) {
    page.$('#record').append(page.document.createElement('i'));
    await page.tick(100);
  }
  assert.match(page.panel().textContent, /Won/);
  page.close();
});

test('one blank field stops the catch-up polling after a single window', async () => {
  const page = openRecord({
    body: recordHtml({ next_step: '' }),
    settings: { fieldLayout: layout('account', 'next_step') }
  });
  await page.tick(40000);
  const checks = countScopeChecks(page);
  await page.tick(120000);
  assert.ok(checks() <= 5, `expected only the slow 30 s check, got ${checks()} passes in 2 min`);
  page.close();
});

test('Refresh restarts catch-up polling for blank fields', async () => {
  const page = openRecord({
    body: recordHtml({ next_step: '' }),
    settings: { fieldLayout: layout('account', 'next_step') }
  });
  await page.tick(60000);
  await page.deliver({ type: 'sncrm/refresh' });
  const checks = countScopeChecks(page);
  await page.tick(10000);
  assert.ok(checks() >= 4, `expected catch-up polling to resume, got ${checks()} passes`);
  page.close();
});

test('the panel Refresh button re-reads values the observers cannot see', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage') } });
  await page.tick(1500);
  // Changing text data in place triggers no childList mutation.
  page.$('[name="stage"]').firstChild.data = 'Won';
  page.$$('.sncrm-btn').find((b) => b.textContent === 'Refresh').click();
  await page.tick(100);
  assert.match(page.panel().textContent, /Won/);
  page.close();
});

test('pills keep names that contain a comma', async () => {
  const page = openRecord({
    body: recordHtml({
      communities: '<div name="communities"><span class="now-pill-button">Energy, Utilities</span><span class="now-pill-button">Public</span></div>'
    }),
    settings: { fieldLayout: layout('account', 'communities') }
  });
  await page.tick(1500);
  assert.deepEqual(page.$$('.sncrm-tag').map((n) => n.textContent), ['Energy, Utilities', 'Public']);
  page.close();
});

test('switching full height off and on applies to an open panel', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage') } });
  await page.tick(1500);
  assert.ok(page.panel().classList.contains('is-full-height'));

  await page.saveSettings({ panelFullHeight: false });
  await page.tick(100);
  assert.ok(!page.panel().classList.contains('is-full-height'));
  assert.equal(page.$$('.sncrm-resize-handle').length, 1);

  await page.saveSettings({ panelFullHeight: true });
  await page.tick(100);
  assert.ok(page.panel().classList.contains('is-full-height'));
  assert.equal(page.$$('.sncrm-resize-handle').length, 0);
  page.close();
});

test('resizing the panel with the keyboard keeps focus on the handle after saving', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage'), panelFullHeight: false } });
  await page.tick(1500);
  const handle = page.$('.sncrm-resize-handle');
  handle.focus();
  handle.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await page.tick(1000);
  assert.equal(page.sync[`${SETTINGS}panelHeightPercent`], 55);
  assert.equal(page.document.activeElement, handle);
  page.close();
});

test('a panel left by an earlier extension instance is replaced', async () => {
  const page = openRecord({
    body: `<section id="sncrm-overview-panel"><p>DEAD PANEL</p></section>${recordHtml()}`,
    settings: { fieldLayout: layout('account', 'stage') }
  });
  await page.tick(1500);
  assert.equal(page.$$('#sncrm-overview-panel').length, 1);
  assert.doesNotMatch(page.panel().textContent, /DEAD PANEL/);
  assert.match(page.panel().textContent, /Acme/);
  page.close();
});

test('an older instance shuts down when a newer one takes over the page', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage') } });
  await page.tick(1500);
  const oldController = page.window.SNCRM.controller;
  const oldPanel = page.panel();
  page.window.__sncrmBooted = false;
  page.window.SNCRM = undefined;
  // Chrome removes these from an instance whose extension was reloaded.
  const { storage } = page.chrome;
  page.document.addEventListener('sncrm:takeover', () => {
    delete page.chrome.storage;
    queueMicrotask(() => { page.chrome.storage = storage; });
  }, { once: true, capture: true });
  page.boot();
  await page.tick(1500);
  assert.equal(oldController._state(), 'idle');
  assert.equal(page.state(), 'mounted');
  assert.equal(page.$$('#sncrm-overview-panel').length, 1);
  assert.notEqual(page.panel(), oldPanel);
  await page.tick(60000);
  assert.equal(page.$$('#sncrm-overview-panel').length, 1);
  page.close();
});

const DESCRIPTION = '<div class="sn-form-field" name="description"><textarea>Scope of work</textarea></div>';

function mockResizeObserver(window) {
  window.__resize = [];
  window.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(el) {
      const report = (height) => this.callback([{ borderBoxSize: [{ blockSize: height }] }]);
      window.__resize.push({ el, report });
      // Browsers always report once when observation starts.
      window.setTimeout(() => report(parseFloat(el.style.height) || 200), 0);
    }
    disconnect() {}
  };
}

test('the native Description height is saved only when the user resizes it', async () => {
  const page = openRecord({
    body: recordHtml({ description: DESCRIPTION }),
    settings: { fieldLayout: layout('account') },
    before: mockResizeObserver
  });
  await page.tick(3000);
  const key = `${SETTINGS}originalDescriptionHeight`;
  assert.equal(page.sync[key], undefined, 'opening a record must not store a height');

  const { el, report } = page.window.__resize.at(-1);
  report(480);
  await page.tick(1000);
  assert.equal(page.sync[key], undefined, 'ServiceNow resizing the field must not store a height');

  el.dispatchEvent(new page.window.Event('pointerdown', { bubbles: true }));
  el.style.height = '500px';
  report(500);
  page.window.dispatchEvent(new page.window.Event('pointerup'));
  await page.tick(1000);
  assert.equal(page.sync[key], 500);
  page.close();
});

test('turning both Description settings off restores the field despite a stored height', async () => {
  const page = openRecord({
    body: recordHtml({ description: DESCRIPTION }),
    settings: { fieldLayout: layout('account'), originalDescriptionHeight: 640 }
  });
  await page.tick(1500);
  const editor = page.$('textarea');
  assert.equal(editor.style.height, '640px');
  await page.saveSettings({ enhanceOriginalDescription: false, largeOriginalDescription: false });
  await page.tick(1000);
  assert.ok(!editor.classList.contains('sncrm-original-description-editor'));
  assert.equal(editor.style.height, '');
  assert.equal(page.$('.sncrm-description-resize-row'), null);
  page.close();
});

test('double-clicking the Description handle returns to automatic height', async () => {
  const page = openRecord({
    body: recordHtml({ description: DESCRIPTION }),
    settings: { fieldLayout: layout('account'), originalDescriptionHeight: 640 }
  });
  await page.tick(1500);
  page.$('.sncrm-description-resize-handle').dispatchEvent(new page.window.MouseEvent('dblclick', { bubbles: true }));
  await page.tick(1000);
  assert.equal(page.sync[`${SETTINGS}originalDescriptionHeight`], null);
  assert.notEqual(page.$('textarea').style.height, '640px');
  page.close();
});

test('clearing the stored height in settings reaches an open page', async () => {
  const page = openRecord({
    body: recordHtml({ description: DESCRIPTION }),
    settings: { fieldLayout: layout('account'), originalDescriptionHeight: 640 }
  });
  await page.tick(1500);
  await page.saveSettings({ originalDescriptionHeight: null });
  await page.tick(4000);
  assert.notEqual(page.$('textarea').style.height, '640px');
  page.close();
});

test('moving to another record shows only the new values', async () => {
  const page = openRecord({ settings: { fieldLayout: layout('account', 'stage') } });
  await page.tick(1500);
  page.goTo(recordUrl(RECORD_B));
  page.$('#record').remove();
  page.document.body.insertAdjacentHTML('beforeend', recordHtml({ account: 'Beta', stage: 'Won' }));
  await page.tick(4000);
  assert.equal(page.panel().getAttribute('data-record-id'), RECORD_B);
  assert.match(page.panel().textContent, /Beta/);
  assert.doesNotMatch(page.panel().textContent, /Acme/);
  page.close();
});

test('a field scan interrupted by an extension reload is not reported as an error', async () => {
  const errors = [];
  const page = openRecord({
    settings: { fieldLayout: layout('account') },
    before: (window) => { window.console.error = (...args) => errors.push(args.map(String).join(' ')); }
  });
  const gone = async () => { throw new Error('Extension context invalidated.'); };
  Object.assign(page.chrome.storage.local, { get: gone, set: gone });
  await page.tick(4000);
  assert.deepEqual(errors, []);
  page.close();
});
