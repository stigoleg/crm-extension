'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openOptions, openPopup, recordUrl } = require('./helpers/page');

test('toggling a field keeps keyboard focus on its checkbox', async () => {
  const page = openOptions({ settings: { fieldLayout: layout('account') } });
  await page.tick(50);
  const box = page.byId('field-status');
  box.focus();
  box.click();
  await page.tick(2000);
  assert.equal(page.document.activeElement, box);
  assert.deepEqual(page.setting('fieldLayout').map((i) => i.key), ['account', 'status']);
  page.close();
});

test('a change made in another tab still updates the page', async () => {
  const page = openOptions({ settings: { fieldLayout: layout('account') } });
  await page.tick(50);
  await page.chrome.storage.sync.set({ 'sncrm.settings.v1.fieldLayout': layout('account', 'stage') });
  await page.tick(50);
  assert.equal(page.byId('field-stage').checked, true);
  page.close();
});

test('Reset to defaults clears a stored Description height', async () => {
  const page = openOptions({ settings: { originalDescriptionHeight: 800 } });
  await page.tick(50);
  page.byId('resetDefaults').click();
  await page.tick(1000);
  assert.equal(page.setting('originalDescriptionHeight'), null);
  page.close();
});

function popupFor(tabReply, settings) {
  return openPopup({
    settings,
    onSend: () => ({ ok: true, tabId: 7, url: recordUrl(), supported: true }),
    tabs: { sendMessage(_id, _msg, cb) { cb(tabReply); } }
  });
}

for (const [name, reply, settings, expected] of [
  ['mounted', { ok: true, state: 'mounted' }, {}, /Active on this tab/],
  ['turned off', { ok: true, state: 'idle' }, { enabled: false }, /turned off/i],
  ['failed', { ok: true, state: 'degraded' }, {}, /couldn.t read/i],
  ['still loading', { ok: true, state: 'waiting' }, {}, /loading/i]
]) {
  test(`popup reports the real panel state: ${name}`, async () => {
    const page = popupFor(reply, settings);
    await page.tick(50);
    assert.match(page.byId('statusText').textContent, expected);
    page.close();
  });
}

test('popup asks for a reload when the page has no content script', async () => {
  const page = openPopup({
    onSend: () => ({ ok: true, tabId: 7, url: recordUrl(), supported: true }),
    tabs: {
      sendMessage(_id, _msg, cb) {
        page.chrome.runtime.lastError = { message: 'Could not establish connection' };
        cb(undefined);
        delete page.chrome.runtime.lastError;
      }
    }
  });
  await page.tick(50);
  assert.match(page.byId('statusText').textContent, /not loaded/i);
  assert.match(page.byId('hint').textContent, /reload/i);
  page.close();
});

test('key facts follow a detected field to its permanent key', async () => {
  const page = openOptions({
    settings: { fieldLayout: layout('account'), collapsedFields: ['detected:tcv', 'stage'] }
  });
  await page.tick(1000);
  assert.deepEqual(page.setting('collapsedFields'), ['tcv', 'stage']);
  page.close();
});

test('the settings page shows the shortcut Chrome really uses', async () => {
  const page = openOptions();
  await page.tick(50);
  assert.equal(page.byId('shortcut').textContent, 'Alt+Shift+P');
  page.close();
});
