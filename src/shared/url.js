(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const { SUPPORTED_PATH_PREFIX, SUPPORTED_SCHEMES } = NS.constants;

  /* Authoritative runtime gate. It checks the path only: Chrome runs the
   * extension, and shows it tab addresses, just on the hosts in the manifest. */
  function parse(url) {
    if (typeof url !== 'string' || !url) return null;
    try { return new URL(url); } catch { return null; }
  }

  function isSupportedUrl(url) {
    const u = parse(url);
    if (!u) return false;
    if (!SUPPORTED_SCHEMES.includes(u.protocol)) return false;
    return u.pathname.startsWith(SUPPORTED_PATH_PREFIX);
  }

  /* The path segment after the table prefix is the opportunity sysId. We
   * use it to detect record-to-record navigation inside the same tab. */
  function extractRecordId(url) {
    const u = parse(url);
    if (!u || !u.pathname.startsWith(SUPPORTED_PATH_PREFIX)) return null;
    const tail = u.pathname.slice(SUPPORTED_PATH_PREFIX.length);
    const seg = tail.split('/', 1)[0];
    return seg || null;
  }

  /* A link to the record itself, without the tab, filters or tracking that the
   * current address may carry. */
  function recordLink(url) {
    const id = isSupportedUrl(url) ? extractRecordId(url) : null;
    return id ? parse(url).origin + SUPPORTED_PATH_PREFIX + id : '';
  }

  NS.url = { isSupportedUrl, extractRecordId, recordLink };
})(typeof self !== 'undefined' ? self : globalThis);
