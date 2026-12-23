'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { record, useExtension } = require('./crm');

const { captureClipboard, openPage, panelWith, worker } = useExtension(test);

const focusedField = (page) => page.evaluate(() => {
  let active = document.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
  const field = active && active.closest('[name]');
  return field && field.getAttribute('name');
});

test('clicking a card scrolls to the field inside ServiceNow and focuses it', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  await page.locator('[data-sncrm-field="due_date"] .sncrm-card-value').click();
  assert.equal(await focusedField(page), 'due_date');

  await page.locator('.sncrm-btn-toggle').click();
  await page.locator('[data-sncrm-field="description"] .sncrm-jump').press('Enter');
  assert.equal(await focusedField(page), 'description');
  await page.waitForFunction(() => {
    const field = document.querySelector('macroponent-crm').shadowRoot.querySelector('textarea');
    const { top, bottom } = field.getBoundingClientRect();
    return top >= 0 && bottom <= window.innerHeight;
  });
  assert.equal(await page.locator('.sncrm-body').isVisible(), false, 'the panel must be out of the way');
  assert.deepEqual(page.errors, []);
});

test('the overview is copied from the form', async () => {
  const page = await openPage(`${record('a')}/params/tab/1?utm=x`);
  await panelWith(page, 'Harbour bid');
  const lastCopy = await captureClipboard(page);
  await page.locator('.sncrm-header button', { hasText: 'Copy' }).click();
  await page.locator('.sncrm-status', { hasText: 'Overview copied' }).waitFor();
  const text = await lastCopy();
  assert.match(text, /^- \*\*Account:\*\* Acme\n/);
  assert.match(text, /### Description\n\nScope of work/);
  assert.ok(text.endsWith(`[Open in ServiceNow](${record('a')})`));
});

test('key facts show while collapsed, let clicks through, and hide on narrow windows', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const facts = page.locator('.sncrm-facts');
  assert.equal(await facts.isVisible(), false);
  await page.locator('.sncrm-btn-toggle').click();
  assert.match(await facts.innerText(), /Stage\s+Proposal\s+APPS Status\s+Active\s+Due Date\s+01\.02\.2020\s+overdue/);

  const box = await page.locator('.sncrm-fact').first().boundingBox();
  const onPanel = await page.evaluate(([x, y]) => (
    Boolean(document.elementFromPoint(x, y).closest('#sncrm-overview-panel'))
  ), [box.x + 10, box.y + 10]);
  assert.equal(onPanel, false, 'clicks must reach ServiceNow');

  await page.setViewportSize({ width: 1000, height: 800 });
  assert.equal(await facts.isVisible(), false);
});

test('Chrome accepts the shortcut, and it toggles the panel', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Harbour bid');
  const shortcut = await (await worker()).evaluate(async () => (
    (await chrome.commands.getAll()).find((c) => c.name === 'toggle-panel').shortcut
  ));
  assert.match(shortcut, /^(Alt\+Shift\+O|⌥⇧O)$/);
  // Key presses from a test never reach Chrome's own shortcut handling.
  await (await worker()).evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    chrome.commands.onCommand.dispatch('toggle-panel', tab);
  });
  await page.locator('.sncrm-body').waitFor({ state: 'hidden' });
});
