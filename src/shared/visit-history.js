/* Remembers what each opportunity looked like, to show what changed since the
 * last visit. Everything stays in `chrome.storage.local` on this computer.
 *
 * One entry per host and record:
 *   now     the values seen most recently
 *   at      when the record was last on screen
 *   base    the values at the end of the previous visit; `now` is compared
 *           with these
 *   baseAt  when that visit ended
 *
 * A visit ends after 30 minutes away, so reloading keeps the marks. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const { extensionContext } = NS;
  const log = NS.log.make('visits');
  const KEY_PREFIX = 'sncrm.visit.v1.';
  const MINUTE_MS = 60 * 1000;
  const BREAK_MS = 30 * MINUTE_MS;
  const SAVE_EVERY_MS = 5 * MINUTE_MS;
  const MAX_RECORDS = 200;
  const MAX_AGE_MS = 90 * 24 * 60 * MINUTE_MS;
  const MAX_TEXT_LENGTH = 120;
  /* A value counts once it has stayed the same this long. A blank field looks
   * the same as one that has not loaded yet, so it needs to stay blank for as
   * long as the panel waits for slow fields. */
  const VALUE_SETTLE_MS = 3000;
  const BLANK_SETTLE_MS = 30 * 1000;
  // Longest the previous record's form may stay up after moving to another.
  const OLD_FORM_MS = 30 * 1000;

  /* Tells texts apart without keeping them (cyrb53, a public-domain hash). */
  function fingerprint(text) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  /* What to keep of a value: short text as it is, long text as { hash }. */
  function keep(text, isLong) {
    const line = String(text || '').replace(/\s+/g, ' ').trim();
    if (!line || (!isLong && line.length <= MAX_TEXT_LENGTH)) return line;
    return { hash: fingerprint(line) };
  }

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const isHidden = () => document.visibilityState === 'hidden';

  function parse(raw) {
    if (!isPlainObject(raw) || !Number.isFinite(raw.at) || !isPlainObject(raw.now)) return null;
    return {
      at: raw.at,
      now: raw.now,
      base: isPlainObject(raw.base) ? raw.base : {},
      baseAt: Number.isFinite(raw.baseAt) ? raw.baseAt : 0
    };
  }

  function report(what, error) {
    if (extensionContext.isInvalidated(error)) log.debug(`extension reloaded during ${what}`);
    else log.error(`${what} failed`, error);
  }

  async function read(key) {
    try {
      return parse((await chrome.storage.local.get(key))[key]);
    } catch (error) {
      report('read', error);
      return null;
    }
  }

  async function write(key, entry) {
    try {
      await chrome.storage.local.set({ [key]: entry });
    } catch (error) {
      report('write', error);
    }
  }

  async function prune() {
    try {
      const items = await chrome.storage.local.get(null);
      const oldest = Date.now() - MAX_AGE_MS;
      const newestFirst = Object.keys(items)
        .filter((key) => key.startsWith(KEY_PREFIX))
        .map((key) => ({ key, at: (parse(items[key]) || { at: 0 }).at }))
        .sort((a, b) => b.at - a.at);
      const expired = newestFirst.filter(({ at }, index) => index >= MAX_RECORDS || at < oldest);
      if (expired.length) await chrome.storage.local.remove(expired.map(({ key }) => key));
    } catch (error) {
      report('cleanup', error);
    }
  }

  async function clear() {
    const items = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(items).filter((key) => key.startsWith(KEY_PREFIX)));
  }

  /* Follows the record on screen. `onReady` is called when the history of the
   * record has been read and `observe` can start to report changes. */
  function createTracker({ onReady }) {
    let key = null;
    let entry = null;        // null until read
    let opening = 0;
    let seen = {};           // { [field]: { value, since } }
    let shown = '';          // the form as last observed
    let left = null;         // the record before this one: { key, shown, at }
    let savedAt = 0;
    let dirty = false;
    let pruned = false;

    async function begin() {
      const mine = ++opening;
      const wanted = key;
      entry = null;
      seen = {};
      const stored = await read(wanted);
      if (mine !== opening) return;
      const now = Date.now();
      if (!stored) entry = { at: now, now: {}, base: {}, baseAt: 0 };
      else if (now - stored.at > BREAK_MS) entry = { at: now, now: { ...stored.now }, base: stored.now, baseAt: stored.at };
      else entry = stored;
      savedAt = 0;
      dirty = false;
      onReady();
    }

    function save() {
      savedAt = entry.at;
      dirty = false;
      const written = write(key, entry);
      if (pruned) return;
      pruned = true;
      written.then(prune);
    }

    function onStorageChange(changes, area) {
      // Cleared in the settings: this visit becomes the first one.
      if (area === 'local' && changes[key] && changes[key].newValue === undefined) begin();
    }

    function open(record) {
      const next = KEY_PREFIX + record;
      if (next === key) return;
      close();
      key = next;
      pruned = false;
      try { chrome.storage.onChanged.addListener(onStorageChange); } catch { /* the extension is gone */ }
      begin();
    }

    /* The tab was hidden: from here on, the user is away. */
    function pause() {
      if (!entry) return;
      entry.at = Date.now();
      save();
    }

    function close() {
      if (!key) return;
      try { chrome.storage.onChanged.removeListener(onStorageChange); } catch { /* already disconnected */ }
      if (entry) {
        if (!isHidden()) entry.at = Date.now();
        if (dirty || entry.at !== savedAt) save();
      }
      left = { key, shown, at: Date.now() };
      opening += 1;
      key = null;
      entry = null;
      shown = '';
    }

    function changesIn(values) {
      const changes = {};
      for (const field of Object.keys(values)) {
        if (!(field in entry.base) || !(field in entry.now)) continue;
        if (!same(entry.now[field], entry.base[field])) {
          changes[field] = { from: entry.base[field], since: entry.baseAt };
        }
      }
      return changes;
    }

    /* `values`: what the form shows now, as { [field]: keep(…) }, without
     * fields that are not on it. `name`: the name of the opportunity on the
     * form, which may not be among them. Returns the changes to mark, and in how many
     * milliseconds to look again when some values have yet to settle. */
    function observe(values, name) {
      if (!entry) return { changes: {}, checkAgainIn: 0 };
      if (isHidden()) return { changes: changesIn(values), checkAgainIn: 0 };
      const now = Date.now();
      if (now - entry.at > BREAK_MS) {
        begin();
        return { changes: {}, checkAgainIn: 0 };
      }
      shown = JSON.stringify([name, values]);
      // After moving to another record, the old form can stay up for a while.
      // Two records can also look alike, so that is only assumed for so long.
      if (left && left.key !== key && left.shown === shown) {
        const wait = left.at + OLD_FORM_MS - now;
        if (wait > 0) return { changes: {}, checkAgainIn: wait };
      }
      left = null;
      entry.at = now;

      let checkAgainIn = 0;
      const before = seen;
      seen = {};
      for (const [field, value] of Object.entries(values)) {
        const known = before[field];
        seen[field] = known && same(known.value, value) ? known : { value, since: now };
        const wait = seen[field].since + (value === '' ? BLANK_SETTLE_MS : VALUE_SETTLE_MS) - now;
        if (wait > 0) {
          checkAgainIn = checkAgainIn ? Math.min(checkAgainIn, wait) : wait;
        } else if (!same(entry.now[field], value)) {
          entry.now[field] = value;
          dirty = true;
        }
      }
      if (dirty || now - savedAt > SAVE_EVERY_MS) save();
      return { changes: changesIn(values), checkAgainIn };
    }

    return { open, pause, close, observe };
  }

  NS.visitHistory = { keep, clear, createTracker };
})(typeof self !== 'undefined' ? self : globalThis);
