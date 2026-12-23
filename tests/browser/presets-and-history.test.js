'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { record, useExtension } = require('./crm');

const { extensionId, openPage, panelWith, worker } = useExtension(test);

const labels = (page) => page.locator('.sncrm-jump').allInnerTexts();

test('a layout made in the settings can be chosen in the panel, the popup and the settings', async () => {
  const id = await extensionId();
  const settings = await openPage(`chrome-extension://${id}/src/options/options.html`);
  await settings.locator('#presetSource').selectOption('DPS');
  await settings.locator('#addPreset').click();
  await settings.locator('#presetSelect option', { hasText: 'DPS' }).waitFor({ state: 'attached' });

  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const choice = page.locator('.sncrm-presets');
  assert.equal(await choice.locator('option:checked').innerText(), 'DPS');
  assert.ok((await labels(page)).some((label) => /DPS Bid Manager/i.test(label)));

  await choice.selectOption({ label: 'My layout' });
  await page.locator('.sncrm-jump', { hasText: 'APPS Client Developer' }).waitFor();
  assert.ok(!(await labels(page)).some((label) => /DPS/i.test(label)));
  assert.equal(await settings.locator('#presetSelect option:checked').innerText(), 'My layout');

  const popup = await openPage(`chrome-extension://${id}/src/popup/popup.html`);
  await popup.locator('#preset').selectOption({ label: 'DPS' });
  await page.locator('.sncrm-jump', { hasText: 'DPS Bid Manager' }).waitFor();

  await page.locator('.sncrm-btn-toggle').click();
  assert.equal(await choice.isVisible(), false, 'only while the panel is open');
  for (const opened of [settings, page, popup]) assert.deepEqual(opened.errors, []);
});

test('a field that changed since the last visit is marked, also after a reload', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const sw = await worker();
  const findEntry = () => sw.evaluate(async () => {
    const items = await chrome.storage.local.get(null);
    return Object.entries(items).find(([key, value]) => key.startsWith('sncrm.visit.') && value.now.stage) || null;
  });
  let found = null;
  for (let i = 0; i < 40 && !found; i++) {
    await page.waitForTimeout(250);
    found = await findEntry();
  }
  assert.ok(found, 'the visit must be stored');
  const [key, entry] = found;
  assert.equal(entry.now.stage, 'Proposal');
  assert.doesNotMatch(JSON.stringify(entry), /Scope of work/);

  // Leave, and pretend that was an hour ago with another stage.
  await page.goto('about:blank');
  await sw.evaluate(async ([k, old]) => {
    await chrome.storage.local.set({ [k]: { ...old, at: Date.now() - 3600_000, now: { ...old.now, stage: 'Lead' } } });
  }, [key, entry]);
  await page.goto(record('a'));
  const mark = page.locator('[data-sncrm-field="stage"] .sncrm-changed');
  await mark.waitFor();
  assert.equal(await mark.innerText(), 'Changed from Lead');
  assert.equal(await page.locator('.sncrm-changed').count(), 1);

  await page.reload();
  await mark.waitFor();
  assert.deepEqual(page.errors, []);
});
