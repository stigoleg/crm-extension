(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const log = NS.log.make('nav');
  const { NAV_POLL_MS } = NS.constants;
  const NAV_POLL_WINDOW_MS = Math.max(NAV_POLL_MS * 4, 2000);

  /* Watch for URL changes in a SPA.
   *  - The Navigation API reports the page's own pushState/replaceState calls.
   *    Wrapping those functions would not work: content scripts run in an
   *    isolated world and never see the page call them.
   *  - popstate/hashchange cover back/forward and fragment hops.
   *  - After any signal, poll for a short while to catch a URL that is
   *    committed late. There is no permanent timer. */
  function start(onChange) {
    let lastUrl = location.href;
    let pollInterval = null;
    let pollWindowTimer = null;

    const emit = (source) => {
      const now = location.href;
      if (now === lastUrl) return;
      const prev = lastUrl;
      lastUrl = now;
      log.debug(`url change via ${source}`, { prev, now });
      try { onChange(now, prev); } catch (e) { log.error('onChange threw', e); }
    };
    const stopPollWindow = () => {
      clearInterval(pollInterval);
      clearTimeout(pollWindowTimer);
      pollInterval = null;
      pollWindowTimer = null;
    };
    const armPollWindow = () => {
      if (pollInterval == null) {
        pollInterval = setInterval(() => emit('poll'), NAV_POLL_MS);
      }
      clearTimeout(pollWindowTimer);
      pollWindowTimer = setTimeout(stopPollWindow, NAV_POLL_WINDOW_MS);
    };

    const onNavigate = () => {
      armPollWindow();
      // The event fires before the URL is committed.
      setTimeout(() => emit('navigate'), 0);
    };
    const onPop = () => { emit('popstate'); armPollWindow(); };
    const onHashChange = () => { emit('hashchange'); armPollWindow(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHashChange);
    if (window.navigation) window.navigation.addEventListener('navigate', onNavigate);

    return function stop() {
      stopPollWindow();
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onHashChange);
      if (window.navigation) window.navigation.removeEventListener('navigate', onNavigate);
    };
  }

  NS.navigation = { start };
})(typeof self !== 'undefined' ? self : globalThis);
