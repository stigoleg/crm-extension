(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  /* `new Date(2026, 1, 31)` silently becomes 3 March, so check that every part
   * survived. */
  function strictDate(y, mo, d, hh, mm, ss) {
    const parts = [y, mo, d, hh || 0, mm || 0, ss || 0].map(Number);
    const [year, month, day, hour, minute, second] = parts;
    const date = new Date(year, month - 1, day, hour, minute, second);
    const same = date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day &&
      hour < 24 && minute < 60 && second < 60;
    return same ? date : null;
  }

  /* Parse common ServiceNow date formats. Handles:
   *   - DD.MM.YYYY            (e.g. 30.04.2026)
   *   - DD.MM.YYYY HH:MM[:SS] (e.g. 16.04.2026 14:00:00)
   *   - DD/MM/YYYY            (locale variant)
   *   - YYYY-MM-DD[ HH:MM:SS] (ISO-ish)
   * Returns a Date in local time, or null if unparseable or not a real date. */
  function parseSnDate(value) {
    if (!value || typeof value !== 'string') return null;
    const s = value.trim();

    // DD.MM.YYYY [HH:MM[:SS]] or DD/MM/YYYY [HH:MM[:SS]]
    let m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) return strictDate(m[3], m[2], m[1], m[4], m[5], m[6]);

    // YYYY-MM-DD [HH:MM:SS]
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) return strictDate(m[1], m[2], m[3], m[4], m[5], m[6]);
    return null;
  }

  /* Whole-day diff ignoring time-of-day. Negative = past. */
  function daysUntil(target, from) {
    if (!(target instanceof Date)) return null;
    const base = from instanceof Date ? from : new Date();
    const a = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    const b = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  /* Color band per product requirements.
   *   overdue / <= 3 days  → red
   *   4 – 9 days           → orange
   *   >= 10 days           → green
   * Returns one of 'red' | 'orange' | 'green'. */
  function countdownTone(days) {
    if (days == null) return 'neutral';
    if (days <= 3) return 'red';
    if (days <= 9) return 'orange';
    return 'green';
  }

  function countdownLabel(days) {
    if (days == null) return '';
    if (days < 0) {
      const n = Math.abs(days);
      return n === 1 ? 'overdue 1 day' : `overdue ${n} days`;
    }
    if (days === 0) return 'today';
    if (days === 1) return 'tomorrow';
    return `in ${days} days`;
  }

  NS.dates = { parseSnDate, daysUntil, countdownTone, countdownLabel };
})(typeof self !== 'undefined' ? self : globalThis);
