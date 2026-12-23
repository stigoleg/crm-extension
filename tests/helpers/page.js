'use strict';

/* Test pages for the real extension code: the content bundle, the options page
 * and the popup, each running in jsdom against an in-memory `chrome`.
 *
 * Time is controlled. Nothing here waits on the real clock, so tests neither
 * race each other nor slow down when they cover long polling windows. */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
const RECORD_A = 'a'.repeat(32);
const RECORD_B = 'b'.repeat(32);
const SETTINGS = 'sncrm.settings.v1.';

function recordUrl(id = RECORD_A, host = 'thehub.soprasteria.com') {
  return `https://${host}/x/ssasi/crm/record/x_ssasi_crm_opportunity/${id}`;
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function contentSources() {
  const builder = read('scripts/build-content-bundle.js');
  const list = /const sourceFiles = \[([\s\S]*?)\];/.exec(builder)[1];
  return Array.from(list.matchAll(/'([^']+)'/g), (m) => m[1]);
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/* Replaces the window's timers, idle callbacks and Date.now. `idleGapMs` is
 * how soon the browser reports idle, which is well under any poll interval. */
function installClock(window, { start = 1_800_000_000_000, idleGapMs = 16 } = {}) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  const add = (fn, delay, repeat) => {
    const id = nextId++;
    const wait = Math.max(1, Number(delay) || 0);
    timers.set(id, { id, fn, at: now + wait, every: repeat ? wait : 0 });
    return id;
  };
  const remove = (id) => { timers.delete(id); };
  window.setTimeout = (fn, delay, ...args) => add(() => fn(...args), delay, false);
  window.setInterval = (fn, delay, ...args) => add(() => fn(...args), delay, true);
  window.clearTimeout = remove;
  window.clearInterval = remove;
  window.requestIdleCallback = (fn) => add(() => fn({
    didTimeout: false,
    timeRemaining: () => 10
  }), idleGapMs, false);
  window.cancelIdleCallback = remove;
  window.requestAnimationFrame = (fn) => add(() => fn(now), 16, false);
  window.cancelAnimationFrame = remove;
  window.Date.now = () => now;

  async function tick(ms) {
    const end = now + ms;
    await flush();
    for (;;) {
      let next = null;
      for (const timer of timers.values()) {
        if (timer.at > end) continue;
        if (!next || timer.at < next.at || (timer.at === next.at && timer.id < next.id)) next = timer;
      }
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.every) next.at = now + next.every;
      else timers.delete(next.id);
      next.fn();
      await flush();
    }
    now = end;
    await flush();
  }

  return { tick, now: () => now, pending: () => timers.size };
}

function makeChrome({ sync = {}, local = {}, onSend } = {}) {
  const changeListeners = new Set();
  const messageListeners = [];
  const sent = [];
  const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const area = (name, data) => ({
    async get(keys) {
      const wanted = keys == null ? Object.keys(data) : [].concat(keys);
      return Object.fromEntries(wanted.filter((k) => k in data).map((k) => [k, copy(data[k])]));
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        if (JSON.stringify(data[k]) === JSON.stringify(v)) continue;
        changes[k] = { oldValue: copy(data[k]), newValue: copy(v) };
        data[k] = copy(v);
      }
      if (Object.keys(changes).length) for (const l of changeListeners) l(changes, name);
    },
    async remove(keys) {
      const changes = {};
      for (const k of [].concat(keys)) {
        if (!(k in data)) continue;
        changes[k] = { oldValue: copy(data[k]) };
        delete data[k];
      }
      if (Object.keys(changes).length) for (const l of changeListeners) l(changes, name);
    }
  });
  const chrome = {
    storage: {
      sync: area('sync', sync),
      local: area('local', local),
      onChanged: {
        addListener: (fn) => changeListeners.add(fn),
        removeListener: (fn) => changeListeners.delete(fn)
      }
    },
    commands: { async getAll() { return [{ name: 'toggle-panel', shortcut: 'Alt+Shift+P' }]; } },
    runtime: {
      id: 'test-extension',
      onMessage: {
        addListener: (fn) => messageListeners.push(fn),
        removeListener: (fn) => {
          const i = messageListeners.indexOf(fn);
          if (i !== -1) messageListeners.splice(i, 1);
        }
      },
      sendMessage(message, cb) {
        sent.push(message);
        const reply = onSend ? onSend(message) : { ok: true };
        if (cb) Promise.resolve(reply).then(cb);
      },
      getURL: (rel) => `chrome-extension://test/${rel}`
    },
    tabs: { create() {}, sendMessage(_id, _msg, cb) { if (cb) cb(undefined); } }
  };
  const deliver = (message) => new Promise((resolve) => {
    for (const listener of messageListeners.slice()) listener(message, null, resolve);
  });
  return { chrome, sync, local, sent, deliver };
}

function prepareWindow(window) {
  window.CSS = window.CSS || {};
  window.CSS.escape = window.CSS.escape || ((v) => String(v).replace(/["\\:]/g, '\\$&'));
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() { return this.textContent; },
    set(value) { this.textContent = value; }
  });
  window.Element.prototype.scrollIntoView = function scrollIntoView() {
    window.__scrolledTo = this;
  };
  // jsdom has no Navigation API; `goTo` reports navigations through this.
  window.navigation = new window.EventTarget();
  window.Element.prototype.setPointerCapture = function setPointerCapture() {};
  window.Element.prototype.releasePointerCapture = function releasePointerCapture() {};
}

/* Fields as they appear on the form: `{ stage: 'Bid' }` or raw markup. */
function recordHtml(fields = {}, { id = 'record' } = {}) {
  const base = { account: 'Acme', opportunity_name: 'Harbour bid', stage: 'Proposal', ...fields };
  const markup = Object.entries(base).map(([name, value]) => (
    String(value).startsWith('<')
      ? value
      : `<now-record-string name="${name}">${value}</now-record-string>`
  )).join('\n');
  return `<div id="${id}">
    <span class="sn-section-header collapsable" aria-expanded="true">Opportunity Information</span>
    ${markup}
  </div>`;
}

function settingsStore(patch = {}) {
  return Object.fromEntries(Object.entries(patch).map(([k, v]) => [SETTINGS + k, v]));
}

function layout(...keys) {
  return keys.map((key) => ({ type: 'field', key, span: 1 }));
}

function openRecord({ body = recordHtml(), settings, sync, local, url = recordUrl(), clock, width = 1440, before } = {}) {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, { url, runScripts: 'outside-only' });
  const { window } = dom;
  prepareWindow(window);
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  const time = installClock(window, clock);
  const env = makeChrome({ sync: sync || settingsStore(settings), local });
  window.chrome = env.chrome;
  if (before) before(window);
  const boot = () => {
    for (const file of contentSources()) window.eval(read(file));
  };
  boot();
  const $ = (selector) => window.document.querySelector(selector);
  return {
    dom,
    window,
    document: window.document,
    ...env,
    ...time,
    boot,
    $,
    $$: (selector) => Array.from(window.document.querySelectorAll(selector)),
    panel: () => window.document.getElementById('sncrm-overview-panel'),
    state: () => window.SNCRM.controller._state(),
    /* The page's own router: the event comes first, then the URL changes. */
    goTo: (next) => {
      window.navigation.dispatchEvent(new window.Event('navigate'));
      window.history.pushState({}, '', next);
    },
    saveSettings: (patch) => env.chrome.storage.sync.set(settingsStore(patch)),
    close: () => {
      // As in a browser, the page is told before it goes away.
      window.dispatchEvent(new window.Event('pagehide'));
      window.close();
    }
  };
}

function openExtensionPage(relPath, { settings, sync, local, onSend, tabs, clock } = {}) {
  const html = read(relPath);
  const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), (m) => (
    path.posix.normalize(path.posix.join(path.posix.dirname(relPath), m[1]))
  ));
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/g, ''), {
    url: `https://extension.test/${relPath}`,
    runScripts: 'outside-only',
    pretendToBeVisual: false
  });
  const { window } = dom;
  prepareWindow(window);
  const time = installClock(window, clock);
  const env = makeChrome({ sync: sync || settingsStore(settings), local, onSend });
  Object.assign(env.chrome.tabs, tabs || {});
  window.chrome = env.chrome;
  for (const file of scripts) window.eval(read(file));
  return {
    dom,
    window,
    document: window.document,
    ...env,
    ...time,
    byId: (id) => window.document.getElementById(id),
    setting: (key) => env.sync[SETTINGS + key],
    close: () => window.close()
  };
}

const openOptions = (opts) => openExtensionPage('src/options/options.html', opts);
const openPopup = (opts) => openExtensionPage('src/popup/popup.html', opts);

module.exports = {
  RECORD_A,
  RECORD_B,
  SETTINGS,
  contentSources,
  flush,
  installClock,
  layout,
  openOptions,
  openPopup,
  openRecord,
  read,
  recordHtml,
  recordUrl,
  settingsStore
};
