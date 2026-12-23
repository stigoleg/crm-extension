/* A content script outlives its extension: after a reload or update the old
 * copy keeps running until the new one takes over, but every browser API it
 * calls fails. That is expected and must not show up as an error. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  function isInvalidated(error) {
    if (typeof chrome === 'undefined' || !chrome.storage) return true;
    return /Extension context invalidated/i.test(String((error && error.message) || error || ''));
  }

  NS.extensionContext = { isInvalidated };
})(typeof self !== 'undefined' ? self : globalThis);
