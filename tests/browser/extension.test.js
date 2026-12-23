'use strict';

/* Loads the real extension in Chromium against a mock CRM. Every request is
 * answered here; nothing reaches a ServiceNow instance. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { launchOptions } = require('./launch');

const ROOT = path.join(__dirname, '..', '..');
const CRM = 'https://thehub.soprasteria.com/x/ssasi/crm';
const record = (id) => `${CRM}/record/x_ssasi_crm_opportunity/${id.repeat(32)}`;

const DEALS = {
  a: { account: 'Acme', opportunity_name: 'Harbour bid', stage: 'Proposal', apps_status: 'Active', due_date: '01.02.2020' },
  b: { account: 'Beta', opportunity_name: 'Rail bid', stage: 'Won', apps_status: 'Closed', due_date: '' }
};

/* A single-page mock: a list that opens records with pushState, and a form that
 * paints a moment later inside a shadow root, as ServiceNow does. */
const MOCK = `<!doctype html><meta charset="utf-8"><title>Mock CRM</title>
<style>
  body { margin: 0; font: 14px sans-serif }
  .top { height: 55px; background: #032d42; color: #fff }
  .now-textarea-field { width: 100%; box-sizing: border-box; min-height: 120px; padding: 12px; resize: vertical }
</style>
<macroponent-crm app-id="crm" macroponent-namespace="x_ssasi"></macroponent-crm>
<script>
  const DEALS = ${JSON.stringify(DEALS)};
  const app = document.querySelector('macroponent-crm').attachShadow({ mode: 'open' });
  app.append(...document.querySelectorAll('style'));
  const main = document.createElement('main');
  app.append(main);
  customElements.define('now-record-string', class extends HTMLElement {
    connectedCallback() {
      const input = document.createElement('input');
      input.value = this.getAttribute('value');
      const text = document.createElement('span');
      text.textContent = this.getAttribute('value');
      this.append(text, input);
    }
  });
  function show() {
    const m = /opportunity\\/([ab])/.exec(location.pathname);
    main.replaceChildren();
    if (!m) { main.innerHTML = '<div class="top">List</div><a id="open" href="#">Harbour bid</a>'; return; }
    setTimeout(() => {
      const deal = DEALS[m[1]];
      main.innerHTML = '<div class="top">Record</div><div id="record">' +
        '<span class="sn-section-header collapsable" aria-expanded="true">Opportunity Information</span>' +
        Object.entries(deal).map(([k, v]) => '<div class="sn-form-field"><label>' + k + '</label><now-record-string name="' + k + '" value="' + v + '"></now-record-string></div>').join('') +
        '<div style="height:1400px"></div>' +
        '<div class="sn-form-field"><label>Description</label><textarea name="description" class="now-textarea-field">Scope of work</textarea></div></div>';
    }, 300);
  }
  window.go = (url) => { history.pushState({}, '', url); show(); };
  show();
</script>`;

let context;
let profile;

async function worker() {
  return context.serviceWorkers()[0] || context.waitForEvent('serviceworker', { timeout: 10000 });
}

async function extensionId() {
  return new URL((await worker()).url()).host;
}

async function storage(area = 'sync') {
  return (await worker()).evaluate((name) => chrome.storage[name].get(null), area);
}

async function openPage(url) {
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e)));
  await page.goto(url);
  return page;
}

const panelText = (page) => page.locator('#sncrm-overview-panel').innerText({ timeout: 8000 });

test.before(async () => {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sncrm-profile-'));
  context = await chromium.launchPersistentContext(profile, launchOptions({
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: ['--headless=new', `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`]
  }));
  await context.route(/^https?:/, (route) => route.fulfill({ contentType: 'text/html', body: MOCK }));
  await worker();
  // Unpacked extensions need developer mode, or Chrome disables them on reload.
  const manager = await context.newPage();
  await manager.goto('chrome://extensions');
  await manager.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
});

test.after(async () => {
  if (context) await context.close();
  if (profile) fs.rmSync(profile, { recursive: true, force: true });
});

test.beforeEach(async () => {
  for (const page of context.pages().slice(1)) await page.close();
  await (await worker()).evaluate(async () => {
    await chrome.storage.sync.clear();
    await chrome.storage.local.clear();
  });
});

test('the panel appears on a record and shows its values', async () => {
  const page = await openPage(record('a'));
  await page.waitForFunction(() => /Harbour bid/.test(document.getElementById('sncrm-overview-panel')?.textContent || ''));
  const text = await panelText(page);
  assert.match(text, /Acme/);
  assert.match(text, /overdue/);
  assert.deepEqual(page.errors, []);
});

test('the panel appears when a record is opened from a list without a page load', async () => {
  const page = await openPage(`${CRM}/list`);
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#sncrm-overview-panel').count(), 0);
  await page.evaluate((url) => window.go(url), record('a'));
  await page.waitForFunction(() => /Harbour bid/.test(document.getElementById('sncrm-overview-panel')?.textContent || ''), null, { timeout: 8000 });
});

test('moving between records replaces every value, and leaving removes the panel', async () => {
  const page = await openPage(record('a'));
  await page.waitForFunction(() => /Acme/.test(document.getElementById('sncrm-overview-panel')?.textContent || ''));
  await page.evaluate((url) => window.go(url), record('b'));
  await page.waitForFunction(() => /Rail bid/.test(document.getElementById('sncrm-overview-panel')?.textContent || ''), null, { timeout: 8000 });
  assert.doesNotMatch(await panelText(page), /Acme|Harbour/);
  await page.evaluate((url) => window.go(url), `${CRM}/list`);
  await page.waitForFunction(() => !document.getElementById('sncrm-overview-panel'), null, { timeout: 5000 });
});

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
  await page.waitForFunction(() => /Acme/.test(document.getElementById('sncrm-overview-panel')?.textContent || ''));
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
