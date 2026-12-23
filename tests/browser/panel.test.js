'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CRM, record, useExtension } = require('./crm');

const { openPage, panelWith } = useExtension(test);

test('the panel appears on a record and shows its values', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const text = await page.locator('#sncrm-overview-panel').innerText();
  assert.match(text, /Acme/);
  assert.match(text, /overdue/);
  assert.deepEqual(page.errors, []);
});

test('the panel appears when a record is opened from a list without a page load', async () => {
  const page = await openPage(`${CRM}/list`);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#sncrm-overview-panel').count(), 0);
  await page.evaluate((url) => window.go(url), record('a'));
  await panelWith(page, 'Harbour bid');
});

test('moving between records replaces every value, and leaving removes the panel', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Acme');
  await page.evaluate((url) => window.go(url), record('b'));
  await panelWith(page, 'Rail bid');
  assert.doesNotMatch(await page.locator('#sncrm-overview-panel').innerText(), /Acme|Harbour/);
  await page.evaluate((url) => window.go(url), `${CRM}/list`);
  await page.waitForFunction(() => !document.getElementById('sncrm-overview-panel'), null, { timeout: 5000 });
});
