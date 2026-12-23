'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { record, useExtension } = require('./crm');

const { extensionId, openPage, panelWith, storage } = useExtension(test);

test('the native Description keeps its own height until the user drags the corner', async () => {
  const page = await openPage(record('a'));
  const editor = page.locator('textarea[name="description"]');
  await page.locator('.sncrm-btn-toggle').click();
  await page.waitForTimeout(1000);
  // Only now: the field has grown to its automatic height, so the corner can
  // be brought inside the viewport.
  await editor.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const key = 'sncrm.settings.v1.originalDescriptionHeight';
  assert.equal((await storage())[key], undefined, 'opening the record stored a height');

  const box = await editor.boundingBox();
  // Overlay scrollbars cover the outermost pixels.
  const x = box.x + box.width - 12;
  await page.mouse.move(x, box.y + box.height - 12);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height + 68, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  const after = await editor.boundingBox();
  assert.ok(after.height > box.height + 50, `expected the corner drag to work: ${box.height} → ${after.height}`);
  assert.ok(Math.abs((await storage())[key] - after.height) <= 2, 'the dragged height was not stored');
});

test('reloading the extension revives the panel without reloading the page', async () => {
  const page = await openPage(record('a'));
  await panelWith(page, 'Acme');
  await page.evaluate(() => { document.getElementById('sncrm-overview-panel').dataset.old = 'yes'; });
  const id = await extensionId();
  const manager = await openPage('chrome://extensions');
  await manager.evaluate((ext) => chrome.developerPrivate.reload(ext, { failQuietly: true }), id);
  await page.waitForFunction(() => {
    const panel = document.getElementById('sncrm-overview-panel');
    return panel && !panel.dataset.old && /Acme/.test(panel.textContent);
  }, null, { timeout: 10000 });
  assert.equal(await page.locator('#sncrm-overview-panel').count(), 1);
  assert.equal(await page.locator('.sncrm-description-resize-row').count(), 1);
  assert.equal(await page.locator('.sncrm-description-copy-row').count(), 1);
  const errors = await manager.evaluate(async (ext) => (
    (await chrome.developerPrivate.getExtensionInfo(ext)).runtimeErrors.map((e) => e.message)
  ), id);
  assert.deepEqual(errors, []);
});

test('settings and popup open without errors', async () => {
  const id = await extensionId();
  for (const file of ['src/options/options.html', 'src/popup/popup.html']) {
    const page = await openPage(`chrome-extension://${id}/${file}`);
    await page.waitForTimeout(300);
    assert.deepEqual(page.errors, [], file);
  }
});
