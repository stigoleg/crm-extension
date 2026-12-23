'use strict';

/* Loads the real extension in Chromium against a mock CRM. Every request is
 * answered here; nothing reaches a ServiceNow instance.
 *
 * Each test file gets its own browser, so the files can run in parallel. */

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
  b: { account: 'Beta', opportunity_name: 'Rail bid', stage: 'Won', apps_status: 'Closed', due_date: '' },
  c: { account: 'Coast', opportunity_name: 'Ferry bid', stage: 'Abandoned by Us', apps_status: '', due_date: '31.10.2024 12:00:00' }
};

/* A single-page mock: a list that opens records with pushState, and a form that
 * paints a moment later inside a shadow root, as ServiceNow does. The header is
 * laid out like the real one: a logo, room for our buttons, then the search. */
const MOCK = `<!doctype html><meta charset="utf-8"><title>Mock CRM</title>
<body style="margin: 0; font: 14px sans-serif">
<style>
  :host { display: block }
  .top { position: relative; height: 55px; box-sizing: border-box; background: #fff; border-bottom: 1px solid #ddd }
  .top b { position: absolute; left: 24px; top: 14px; font-size: 24px }
  .search { position: absolute; left: var(--search-left, 720px); right: 230px; top: 8px; height: 36px; box-sizing: border-box;
    border: 1px solid #b9b9c3; border-radius: 4px; padding: 0 12px }
  #record { padding: 0 24px 24px }
  .search input { width: 100%; height: 100%; border: 0; padding: 0; outline: 0 }
  .now-textarea-field { width: 100%; box-sizing: border-box; min-height: 120px; padding: 12px; resize: vertical }
</style>
<macroponent-crm app-id="crm" macroponent-namespace="x_ssasi"></macroponent-crm>
<script>
  const DEALS = ${JSON.stringify(DEALS)};
  const app = document.querySelector('macroponent-crm').attachShadow({ mode: 'open' });
  app.append(...document.querySelectorAll('style'));
  const main = document.createElement('main');
  app.append(main);
  // The search field has a shadow root of its own, and its border is on a wrapper.
  customElements.define('crm-header', class extends HTMLElement {
    connectedCallback() {
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = '<div class="top"><b>CRM</b><div class="search"><input aria-label="Search"></div></div>';
      root.prepend(app.querySelector('style').cloneNode(true));
    }
  });
  // So does a text area, as on the real form.
  customElements.define('now-textarea', class extends HTMLElement {
    connectedCallback() {
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = '<textarea name="description" class="now-textarea-field"></textarea>';
      root.firstChild.value = this.getAttribute('value');
      root.prepend(app.querySelector('style').cloneNode(true));
    }
  });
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
    const m = /opportunity\\/([a-c])/.exec(location.pathname);
    main.replaceChildren();
    if (!m) { main.innerHTML = '<a id="open" href="#">Harbour bid</a>'; return; }
    setTimeout(() => {
      const deal = DEALS[m[1]];
      main.innerHTML = '<div id="record">' +
        '<span class="sn-section-header collapsable" aria-expanded="true">Opportunity Information</span>' +
        Object.entries(deal).map(([k, v]) => '<div class="sn-form-field"><label>' + k + '</label><now-record-string name="' + k + '" value="' + v + '"></now-record-string></div>').join('') +
        '<div style="height:1400px"></div>' +
        '<div class="sn-form-field"><label>Description</label><now-textarea value="Scope of work"></now-textarea></div></div>';
    }, 300);
  }
  // One header for the whole visit, like ServiceNow's.
  main.before(document.createElement('crm-header'));
  window.go = (url) => { history.pushState({}, '', url); show(); };
  show();
</script>`;

/* Registers the browser's setup and teardown with `test` and returns helpers. */
function useExtension(test) {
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

  /* Collects what the extension copies, instead of writing to the clipboard of
   * whoever runs the tests. Returns a function that reads the last copy. */
  async function captureClipboard(page) {
    await page.bringToFront();
    await (await worker()).evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      // Runs beside the content script, which the page itself cannot reach.
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          Clipboard.prototype.writeText = async (text) => { document.documentElement.dataset.copied = text; };
        }
      });
    });
    return () => page.evaluate(() => document.documentElement.dataset.copied);
  }

  /* Waits until the panel shows the text, and returns everything it shows. */
  async function panelWith(page, text) {
    await page.waitForFunction((wanted) => {
      const panel = document.getElementById('sncrm-overview-panel');
      return panel && panel.textContent.includes(wanted);
    }, text, { timeout: 8000 });
    return page.locator('#sncrm-overview-panel').innerText();
  }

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

  return { captureClipboard, extensionId, openPage, panelWith, storage, worker };
}

module.exports = { CRM, record, useExtension };
