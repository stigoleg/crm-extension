/* DOM helpers shared by everything that reads the ServiceNow page. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  /* The parent element, stepping out of a shadow root to its host. */
  function parentElementOrHost(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const rootNode = node.getRootNode && node.getRootNode();
    return rootNode && rootNode.host instanceof Element ? rootNode.host : null;
  }

  /* Visible text on one line, with no-break spaces treated as spaces. */
  function textOf(el) {
    if (!el) return '';
    return (el.innerText || el.textContent || '').replace(/[\u00A0\s]+/g, ' ').trim();
  }

  NS.dom = { parentElementOrHost, textOf };
})(typeof self !== 'undefined' ? self : globalThis);
