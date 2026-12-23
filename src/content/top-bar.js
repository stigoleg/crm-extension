/* How much of ServiceNow's top bar is free beside the panel's buttons.
 *
 * The bar is ServiceNow's, and its layout depends on the window, the user's
 * menus and the version. So nothing is assumed about it: we look at what is
 * actually drawn there. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  const CONTROLS = 'input, textarea, select, button, a[href], img, svg, canvas, [contenteditable="true"], ' +
    '[role="button"], [role="combobox"], [role="searchbox"], [role="textbox"]';

  // Fully transparent is `rgba(…, 0)` or `color(… / 0)`; plain `rgb(0, 0, 0)` is black.
  const isVisibleColour = (colour) => Boolean(colour) && !/^rgba\(.*, 0\)$|\/ 0\)$/.test(colour);
  const isEmpty = (box) => box.right <= box.left || box.bottom <= box.top;
  const overlap = (a, b) => ({
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom)
  });

  /* What is drawn inside an element: its shadow root if it has one, and for a
   * slot the nodes that were put into it. */
  function drawnChildren(el) {
    if (el.shadowRoot) return el.shadowRoot.childNodes;
    const slotted = el.localName === 'slot' ? el.assignedNodes() : [];
    return slotted.length ? slotted : el.childNodes;
  }

  /* Whether an element's own box can be seen against what is behind it. Lines
   * above and below do not count: they usually belong to the bar itself. */
  function isDrawn(style, behind) {
    return style.backgroundImage !== 'none' ||
      style.boxShadow !== 'none' ||
      (isVisibleColour(style.backgroundColor) && style.backgroundColor !== behind) ||
      ['Left', 'Right'].some((side) => (
        parseFloat(style[`border${side}Width`]) > 0 && isVisibleColour(style[`border${side}Color`])
      ));
  }

  /* The free width from `start` rightwards between `top` and `bottom`, and the
   * element that ends it (null at the edge of the window). */
  function freeWidth({ start, top, bottom, ignore }) {
    let edge = document.documentElement.clientWidth || window.innerWidth;
    let endsAt = null;

    const block = (box, el) => {
      if (isEmpty(box) || box.left >= edge) return;
      edge = box.left;
      endsAt = el;
    };

    /* `area` is the part of the free space the element can draw in. */
    const visit = (node, area, behind) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.data.trim()) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        block(overlap(range.getBoundingClientRect(), area), node.parentElement);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node === ignore) return;
      const box = node.getBoundingClientRect();
      const hasBox = !isEmpty(box);
      // Most of the page is below the bar, and is left out here as a whole.
      if (hasBox && (box.bottom <= top || box.top >= bottom || box.left >= edge)) return;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.opacity === '0') return;

      const visible = style.visibility === 'visible';
      // A box that starts further left holds the free space rather than ending
      // it, unless it is a control.
      if (hasBox && visible && (node.matches(CONTROLS) || (box.left >= start && isDrawn(style, behind)))) {
        block(overlap(box, area), node);
      }
      let inside = style.position === 'fixed' ? { left: start, right: Infinity, top, bottom } : area;
      if (style.overflowX !== 'visible' && style.display !== 'contents') inside = overlap(inside, box);
      if (isEmpty(inside)) return;
      const colour = visible && isVisibleColour(style.backgroundColor) ? style.backgroundColor : behind;
      for (const child of drawnChildren(node)) visit(child, inside, colour);
    };

    visit(document.body, { left: start, right: Infinity, top, bottom }, '');
    return { width: Math.max(0, edge - start), endsAt };
  }

  NS.topBar = { freeWidth };
})(typeof self !== 'undefined' ? self : globalThis);
