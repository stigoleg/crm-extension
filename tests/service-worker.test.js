'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'background', 'service-worker.js'), 'utf8');
const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')
);

let passed = 0;
let failed = 0;
const pending = [];
let queue = Promise.resolve();

function test(name, fn) {
  // One at a time: tests that share the event loop starve each other's timers.
  queue = queue
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ok  ${name}`);
    })
    .catch((err) => {
      failed++;
      console.log(`  FAIL ${name}`);
      console.log(`       ${err.message}`);
      if (err.stack) console.log(err.stack.split('\n').slice(1).join('\n'));
    });
  pending.push(queue);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createEvent() {
  const listeners = [];
  return {
    listeners,
    addListener(listener) {
      listeners.push(listener);
    }
  };
}

function makeChrome(overrides = {}) {
  const tabsOnUpdated = createEvent();
  const tabsOnActivated = createEvent();
  const tabsOnRemoved = createEvent();
  const runtimeOnInstalled = createEvent();
  const runtimeOnMessage = createEvent();
  const commandsOnCommand = createEvent();

  const chrome = {
    action: {
      setBadgeBackgroundColor() {},
      setBadgeText() {}
    },
    tabs: {
      onUpdated: tabsOnUpdated,
      onActivated: tabsOnActivated,
      onRemoved: tabsOnRemoved,
      async sendMessage() {
        throw new Error('no receiver');
      },
      async get() {
        return { id: 1, status: 'complete', url: '' };
      },
      async query() {
        return [];
      },
      create(_opts, cb) {
        if (cb) cb();
      }
    },
    commands: { onCommand: commandsOnCommand },
    runtime: {
      onInstalled: runtimeOnInstalled,
      onMessage: runtimeOnMessage,
      getManifest() {
        return manifest;
      },
      openOptionsPage(cb) {
        if (cb) cb();
      },
      getURL(rel) {
        return `chrome-extension://test/${rel}`;
      }
    },
    scripting: {
      async insertCSS() {},
      async executeScript() {}
    }
  };

  Object.assign(chrome.action, overrides.action || {});
  Object.assign(chrome.tabs, overrides.tabs || {});
  Object.assign(chrome.runtime, overrides.runtime || {});
  Object.assign(chrome.scripting, overrides.scripting || {});

  return {
    chrome,
    events: {
      tabsOnUpdated,
      tabsOnActivated,
      tabsOnRemoved,
      runtimeOnInstalled,
      runtimeOnMessage,
      commandsOnCommand
    }
  };
}

function loadServiceWorker(chrome) {
  const context = {
    console,
    chrome,
    importScripts() {},
    self: {
      SNCRM: {
        constants: {
          MSG: {
            GET_STATUS: 'sncrm/get-status',
            OPEN_OPTIONS: 'sncrm/open-options',
            TOGGLE_PANEL: 'sncrm/toggle-panel'
          }
        },
        url: {
          isSupportedUrl(raw) {
            try {
              const parsed = new URL(raw);
              return parsed.protocol === 'https:' &&
                parsed.pathname.startsWith('/x/ssasi/crm/record/x_ssasi_crm_opportunity/');
            } catch {
              return false;
            }
          }
        },
        log: {
          make() {
            return {
              debug() {},
              info() {},
              warn() {},
              error() {}
            };
          }
        }
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(src, context);
}

async function run() {
  console.log('service worker activation fallback');

  test('opening an opportunity without a page load injects the fallback content script once', async () => {
    const insertCssCalls = [];
    const executeCalls = [];
    const { chrome, events } = makeChrome({
      tabs: {
        async sendMessage() {
          throw new Error('Could not establish connection');
        }
      },
      scripting: {
        async insertCSS(details) {
          insertCssCalls.push(details);
        },
        async executeScript(details) {
          executeCalls.push(details);
        }
      }
    });

    loadServiceWorker(chrome);
    const [listener] = events.tabsOnUpdated.listeners;
    assert(listener, 'expected the worker to register a tab-update listener');

    // What Chrome reports for the page's own pushState.
    const url = 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    listener(17, { status: 'loading', url }, { id: 17, status: 'loading', url });
    listener(17, { status: 'complete' }, { id: 17, status: 'complete', url });
    await flush();
    await flush();

    assertEqual(insertCssCalls.length, 1, 'expected one CSS injection fallback');
    assertEqual(executeCalls.length, 1, 'expected one script injection fallback');
    assertEqual(insertCssCalls[0].target.tabId, 17, 'expected CSS injection into the supported tab');
    assertEqual(executeCalls[0].target.tabId, 17, 'expected script injection into the supported tab');
    assert(
      JSON.stringify(insertCssCalls[0].files) === JSON.stringify(manifest.content_scripts[0].css),
      'expected the fallback CSS files to come from the manifest content script entry'
    );
    assert(
      JSON.stringify(executeCalls[0].files) === JSON.stringify(manifest.content_scripts[0].js),
      'expected the fallback script files to come from the manifest content script entry'
    );
  });

  test('complete-page updates do not reinject when the content script is already present', async () => {
    let executeCalls = 0;
    const { chrome, events } = makeChrome({
      tabs: {
        async sendMessage() {
          return { ok: true, state: 'mounted' };
        }
      },
      scripting: {
        async insertCSS() {
          throw new Error('should not inject CSS when content script is already present');
        },
        async executeScript() {
          executeCalls++;
        }
      }
    });

    loadServiceWorker(chrome);
    const [listener] = events.tabsOnUpdated.listeners;
    assert(listener, 'expected the worker to register a tab-update listener');

    listener(21, { status: 'complete' }, {
      id: 21,
      status: 'complete',
      url: 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    });
    await flush();
    await flush();

    assertEqual(executeCalls, 0, 'expected no fallback injection when the content script already responds');
  });

  test('a tab whose document was replaced is checked again and injected', async () => {
    // A remembered "already there" would be wrong for the second document.
    const answers = [{ ok: true, state: 'mounted' }, undefined];
    const executed = [];
    const { chrome, events } = makeChrome({
      tabs: {
        async sendMessage() {
          return answers.shift();
        }
      },
      scripting: {
        async executeScript(details) {
          executed.push(details.target.tabId);
        }
      }
    });

    loadServiceWorker(chrome);
    const [listener] = events.tabsOnUpdated.listeners;
    const tab = {
      id: 9,
      status: 'complete',
      url: 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/cccccccccccccccccccccccccccccccc'
    };
    listener(9, { status: 'complete' }, tab);
    await flush();
    await flush();
    assertEqual(executed.length, 0, 'expected no injection while the page answers');

    listener(9, { status: 'complete' }, tab);
    await flush();
    await flush();
    assertEqual(executed.join(), '9', 'expected the new document to get the content script');
  });

  test('leaving the CRM clears the badge even though the new address is hidden', async () => {
    const badges = [];
    const { chrome, events } = makeChrome({
      action: { setBadgeText: ({ text }) => badges.push(text) }
    });

    loadServiceWorker(chrome);
    const [listener] = events.tabsOnUpdated.listeners;
    const url = 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/dddddddddddddddddddddddddddddddd';
    listener(4, { status: 'loading', url }, { id: 4, status: 'loading', url });
    listener(4, { status: 'loading' }, { id: 4, status: 'loading' });

    assertEqual(JSON.stringify(badges), JSON.stringify(['ON', '']), 'expected the badge to follow the tab');
  });

  test('the keyboard shortcut reaches the active tab, and a tab without a panel is no error', async () => {
    const sent = [];
    const { chrome, events } = makeChrome({
      tabs: {
        async sendMessage(tabId, message) {
          sent.push([tabId, message.type]);
          throw new Error('Could not establish connection');
        }
      }
    });
    const unhandled = [];
    const onUnhandled = (error) => unhandled.push(error);
    process.on('unhandledRejection', onUnhandled);

    loadServiceWorker(chrome);
    const [listener] = events.commandsOnCommand.listeners;
    listener('toggle-panel', { id: 12 });
    listener('something-else', { id: 12 });
    listener('toggle-panel', undefined);
    await flush();
    await flush();
    process.off('unhandledRejection', onUnhandled);

    assertEqual(JSON.stringify(sent), JSON.stringify([[12, 'sncrm/toggle-panel']]), 'expected one toggle message');
    assertEqual(unhandled.length, 0, 'expected the missing panel to be ignored');
  });

  test('installing or updating injects into opportunity tabs that are already open', async () => {
    const executed = [];
    const queries = [];
    const { chrome, events } = makeChrome({
      tabs: {
        async query(filter) {
          queries.push(filter);
          return [
            { id: 5, url: 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' },
            { id: 6, url: 'https://thehub.soprasteria.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/ffffffffffffffffffffffffffffffff' }
          ];
        }
      },
      scripting: {
        async insertCSS() {},
        async executeScript(details) {
          // One discarded or closed tab must not stop the others.
          if (details.target.tabId === 5) throw new Error('No tab with id: 5');
          executed.push(details.target.tabId);
        }
      }
    });

    loadServiceWorker(chrome);
    events.runtimeOnInstalled.listeners[0]({ reason: 'update' });
    await flush();
    await flush();

    assertEqual(JSON.stringify(queries[0].url), JSON.stringify(manifest.content_scripts[0].matches), 'expected only opportunity tabs to be queried');
    assertEqual(executed.join(), '6', 'expected the remaining tab to be updated');
  });

  await Promise.all(pending);
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
