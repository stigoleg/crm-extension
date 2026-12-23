'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openOptions, openPopup, openRecord, recordHtml, recordUrl, SETTINGS } = require('./helpers/page');

const PRESET = 'sncrm.preset.v1.';
const field = (key, span = 1) => ({ type: 'field', key, span });
const MINE = [field('account', 2), { type: 'empty', id: 'gap', span: 1 }, field('detected:partner_focus', 3), field('stage')];
const shape = (items) => items.map((i) => (i.type === 'empty' ? '-' : `${i.key}:${i.span}`));
const choose = async (page, select, value) => {
  select.value = value;
  select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
  await page.tick(1000);
};
const add = async (page, source) => {
  page.byId('presetSource').value = source;
  page.byId('addPreset').click();
  await page.tick(1000);
};
const names = (select) => Array.from(select.options, (o) => o.textContent);

async function options(settings) {
  const page = openOptions({ settings });
  await page.tick(50);
  return page;
}

test('the current layout is the first preset, and nothing is stored until there are two', async () => {
  const page = await options({ fieldLayout: MINE });
  assert.deepEqual(names(page.byId('presetSelect')), ['My layout']);
  assert.equal(page.byId('deletePreset').disabled, true, 'the only layout cannot be deleted');
  assert.deepEqual(Object.keys(page.sync).filter((k) => k.startsWith(PRESET)), []);
  page.close();
});

test('a template becomes a new layout, and switching back restores the first one exactly', async () => {
  const page = await options({ fieldLayout: MINE, columns: 4 });
  await add(page, 'APPS');
  const select = page.byId('presetSelect');
  assert.deepEqual(names(select), ['My layout', 'APPS']);
  assert.equal(select.selectedOptions[0].textContent, 'APPS');
  const apps = page.setting('fieldLayout').map((i) => i.key);
  assert.ok(apps.includes('account') && apps.includes('apps_substatus') && apps.includes('description'));
  assert.ok(!apps.some((key) => /^(dps|advisory)_/.test(key)));
  assert.equal(page.setting('columns'), 3);

  await choose(page, select, select.options[0].value);
  assert.deepEqual(shape(page.setting('fieldLayout')), shape(MINE));
  assert.equal(page.setting('columns'), 4);
  page.close();
});

test('edits stay with the layout they were made in, even right before switching', async () => {
  const page = await options({ fieldLayout: layout('account') });
  await add(page, 'copy');
  page.byId('field-stage').click();
  const select = page.byId('presetSelect');
  await choose(page, select, select.options[0].value); // no time for the autosave
  assert.deepEqual(shape(page.setting('fieldLayout')), ['account:1']);
  await choose(page, select, select.options[1].value);
  assert.deepEqual(shape(page.setting('fieldLayout')), ['account:1', 'stage:1']);
  page.close();
});

test('a layout can be renamed and deleted', async () => {
  const page = await options({ fieldLayout: layout('account') });
  await add(page, 'DPS');
  const name = page.byId('presetName');
  assert.equal(name.value, 'DPS');
  name.value = '  Delivery  ';
  name.dispatchEvent(new page.window.Event('change'));
  await page.tick(500);
  assert.deepEqual(names(page.byId('presetSelect')), ['My layout', 'Delivery']);

  page.window.confirm = () => false;
  page.byId('deletePreset').click();
  await page.tick(500);
  assert.equal(page.byId('presetSelect').options.length, 2, 'cancelled');
  page.window.confirm = () => true;
  page.byId('deletePreset').click();
  await page.tick(500);
  assert.deepEqual(names(page.byId('presetSelect')), ['My layout']);
  assert.deepEqual(shape(page.setting('fieldLayout')), ['account:1']);
  assert.equal(Object.keys(page.sync).filter((k) => k.startsWith(PRESET)).length, 1);
  page.close();
});

test('there are at most ten layouts, with names that can be told apart', async () => {
  const page = await options({ fieldLayout: layout('account') });
  for (let i = 0; i < 11; i++) await add(page, 'copy');
  const all = names(page.byId('presetSelect'));
  assert.equal(all.length, 10);
  assert.equal(new Set(all).size, 10);
  assert.equal(page.byId('addPreset').disabled, true);
  page.close();
});

test('a layout with every field fits in what Chrome syncs per item', async () => {
  const page = await options({ fieldLayout: layout('account') });
  page.byId('selectAll').click();
  await add(page, 'copy');
  for (const [key, value] of Object.entries(page.sync)) {
    const size = key.length + Buffer.byteLength(JSON.stringify(value));
    assert.ok(size < 8192, `${key} takes ${size} bytes`);
  }
  page.close();
});

test('the panel offers the layouts and switches at once', async () => {
  const page = openRecord({
    body: recordHtml(),
    settings: { fieldLayout: layout('account') },
    sync: {
      [`${SETTINGS}fieldLayout`]: layout('account'),
      [`${PRESET}short`]: { name: 'Short', order: 5, columns: 2, items: ['stage:1', '-', 'opportunity_name:2'] }
    }
  });
  await page.tick(1500);
  const select = page.$('.sncrm-presets');
  assert.deepEqual(names(select), ['My layout', 'Short']);
  await choose(page, select, 'short');
  assert.deepEqual(page.$$('.sncrm-cards > *').map((n) => n.dataset.sncrmField || '-'), ['stage', '-', 'opportunity_name']);
  assert.equal(page.$('.sncrm-presets').value, 'short');
  page.close();
});

test('the panel hides the choice when there is only one layout', async () => {
  const page = openRecord();
  await page.tick(1500);
  assert.equal(page.$('.sncrm-presets').hidden, true);
  page.close();
});

test('the popup switches layout too', async () => {
  const page = openPopup({
    sync: {
      [`${SETTINGS}fieldLayout`]: layout('account'),
      [`${PRESET}short`]: { name: 'Short', order: 5, columns: 2, items: ['stage:1'] }
    },
    onSend: () => ({ ok: true, tabId: 7, url: recordUrl(), supported: true }),
    tabs: { sendMessage(_id, _msg, cb) { cb({ ok: true, state: 'mounted' }); } }
  });
  await page.tick(50);
  await choose(page, page.byId('preset'), 'short');
  assert.deepEqual(shape(page.setting('fieldLayout')), ['stage:1']);
  assert.equal(page.setting('activePreset'), 'short');
  page.close();
});

test('damaged preset data is ignored instead of breaking the panel', async () => {
  const page = openRecord({
    sync: {
      [`${SETTINGS}fieldLayout`]: layout('account'),
      [`${PRESET}a`]: null,
      [`${PRESET}b`]: { name: 7, items: 'x' },
      [`${PRESET}c`]: { name: 'Fine', order: 1, columns: 99, items: ['stage:77', 5, null, ':1', 'stage:1'] }
    }
  });
  await page.tick(1500);
  assert.deepEqual(names(page.$('.sncrm-presets')), ['My layout', 'Fine']);
  await choose(page, page.$('.sncrm-presets'), 'c');
  assert.deepEqual(page.$$('.sncrm-card').map((n) => n.dataset.sncrmField), ['stage']);
  page.close();
});
