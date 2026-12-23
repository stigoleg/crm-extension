(function () {
  'use strict';
  const { storage, messages, constants, presets } = self.SNCRM;
  const { MSG } = constants;

  const $ = (id) => document.getElementById(id);
  const statusRoot = $('status');
  const statusText = $('statusText');
  const hint = $('hint');
  const quickToggles = $('quickToggles');
  const enabledCb = $('enabled');
  const expandedCb = $('expanded');
  const debugCb = $('debug');
  const presetRow = $('presetRow');
  const presetSelect = $('preset');
  const refreshBtn = $('refresh');
  const openOptionsBtn = $('openOptions');

  let currentTabId = null;
  let supported = false;

  function describeStatus(settings, page) {
    if (!supported) {
      return {
        ok: false,
        text: 'Not a CRM opportunity page',
        hint: 'Settings below are saved globally and apply on supported opportunity pages.'
      };
    }
    if (!settings.enabled) {
      return { ok: false, text: 'Overview panel is turned off', hint: 'Turn it on below to show it on this page.' };
    }
    if (!page || !page.ok) {
      return { ok: false, text: 'Panel not loaded', hint: 'Reload this page to load the overview panel.' };
    }
    switch (page.state) {
      case 'mounted':
        return { ok: true, text: 'Active on this tab', hint: 'The overview panel is showing on this page.' };
      case 'degraded':
        return {
          ok: false,
          text: 'Couldn’t read this opportunity',
          hint: 'The form took too long to appear. Press Refresh panel, or reopen the record.'
        };
      default:
        return { ok: true, text: 'Loading…', hint: 'Waiting for ServiceNow to finish loading the form.' };
    }
  }

  async function render() {
    const settings = await storage.get();
    enabledCb.checked = Boolean(settings.enabled);
    expandedCb.checked = !settings.defaultCollapsed;
    debugCb.checked = Boolean(settings.debug);

    const { all, active } = await presets.list();
    presetRow.hidden = all.length < 2;
    presetSelect.replaceChildren(...all.map(({ id, name }) => new Option(name, id)));
    presetSelect.value = active.id;

    const res = await messages.send({ type: MSG.GET_STATUS });
    supported = Boolean(res && res.supported);
    currentTabId = res && res.tabId;

    const page = supported && settings.enabled && currentTabId != null
      ? await messages.sendToTab(currentTabId, { type: MSG.GET_STATUS })
      : null;
    const status = describeStatus(settings, page);
    statusRoot.classList.toggle('supported', status.ok);
    statusRoot.classList.toggle('unsupported', !status.ok);
    statusText.textContent = status.text;
    hint.textContent = status.hint;

    // Refresh + page-specific toggles only usable when supported; settings
    // stay editable either way.
    refreshBtn.classList.toggle('disabled', !supported);
    refreshBtn.disabled = !supported;
  }

  async function patch(partial) {
    await storage.set(partial);
  }

  enabledCb.addEventListener('change', () => patch({ enabled: enabledCb.checked }));
  expandedCb.addEventListener('change', () => patch({ defaultCollapsed: !expandedCb.checked }));
  debugCb.addEventListener('change', () => patch({ debug: debugCb.checked }));
  presetSelect.addEventListener('change', async () => {
    const ok = await presets.switchTo(presetSelect.value).catch(() => false);
    if (!ok) render();
  });

  refreshBtn.addEventListener('click', async () => {
    if (!supported || currentTabId == null) return;
    await messages.sendToTab(currentTabId, { type: MSG.REFRESH });
  });

  openOptionsBtn.addEventListener('click', async () => {
    // Route through the service worker so it can fall back to tabs.create
    // if chrome.runtime.openOptionsPage misbehaves in this Chrome build.
    const res = await messages.send({ type: MSG.OPEN_OPTIONS });
    if (!res || !res.ok) {
      // Last-resort: open the options HTML directly from the popup.
      const url = chrome.runtime.getURL('src/options/options.html');
      chrome.tabs.create({ url });
    }
    window.close();
  });

  // React to setting changes made elsewhere (options page, other tabs).
  storage.onChange(() => { render(); });

  // Guard against the quickToggles section being shown while storage is still
  // loading — `render` resolves fast, but we mark disabled initially.
  quickToggles.classList.add('disabled');
  render().finally(() => quickToggles.classList.remove('disabled'));
})();
