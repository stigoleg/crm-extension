(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  /* How long the browser may hold back a due task while it is busy. */
  const IDLE_GRACE_MS = 200;

  /* Run `fn` once at least `delay` ms have passed, at the next idle moment.
   *
   * `requestIdleCallback(fn, { timeout })` alone is not a delay: `timeout` is
   * only the longest the browser may wait, so on a quiet page the callback runs
   * within milliseconds. The delay has to come from a timer first. */
  function whenIdleAfter(fn, delay = 0) {
    const wait = Math.max(0, Number(delay) || 0);
    const hasIdle = typeof root.requestIdleCallback === 'function';
    let timer = null;
    let idle = null;

    const run = () => {
      timer = null;
      idle = null;
      fn();
    };
    const waitForIdle = () => {
      timer = null;
      if (!hasIdle) { run(); return; }
      idle = root.requestIdleCallback(run, { timeout: IDLE_GRACE_MS });
    };

    if (wait > 0 || !hasIdle) timer = root.setTimeout(waitForIdle, wait);
    else waitForIdle();

    return {
      cancel() {
        if (timer != null) root.clearTimeout(timer);
        if (idle != null && typeof root.cancelIdleCallback === 'function') root.cancelIdleCallback(idle);
        timer = null;
        idle = null;
      }
    };
  }

  NS.schedule = { whenIdleAfter };
})(typeof self !== 'undefined' ? self : globalThis);
