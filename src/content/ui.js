(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const log = NS.log.make('ui');
  const { PANEL_ID } = NS.constants;
  const { byKey } = NS.fieldRegistry;

  const TOGGLE_SHOW = 'Expand';
  const TOGGLE_HIDE = 'Collapse';
  const MOBILE_MAX_WIDTH = 720;
  const TABLET_MAX_WIDTH = 1024;
  // Between our buttons and what follows them, and before ServiceNow's search.
  const HEADER_GAP = 8;
  const CLEARANCE = 12;
  // Below this a layout menu cannot show enough of a name to be of use.
  const MIN_PRESETS_WIDTH = 72;
  const renderStateByContent = new WeakMap();

  function el(tag, opts = {}) {
    const n = document.createElement(tag);
    if (opts.className) n.className = opts.className;
    if (opts.text != null) n.textContent = opts.text;
    if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) n.setAttribute(k, v);
    return n;
  }

  /* Group the integer part of a number with spaces and keep its decimals.
   *
   * Values arrive as ServiceNow displays them, so either `,` or `.` may be the
   * decimal mark. Anything unclear is returned untouched — "1,500" could be
   * fifteen hundred or one and a half — because showing a wrong amount is worse
   * than showing an unformatted one. */
  function formatNumber(v) {
    if (v == null) return '';
    const original = String(v).trim();
    const compact = original.replace(/[\s\u00A0\u202F'_]/g, '');
    const m = /^(-?)(\d[\d.,]*)$/.exec(compact);
    if (!m) return original;
    const [, sign, body] = m;

    const marks = body.replace(/\d/g, '');
    let integer = body;
    let decimals = '';
    if (marks) {
      const last = marks[marks.length - 1];
      const mixed = marks.includes(',') && marks.includes('.');
      const at = body.lastIndexOf(last);
      if (marks.length === 1 || mixed) {
        const fraction = body.slice(at + 1);
        if (!fraction || (marks.length === 1 && fraction.length === 3)) return original;
        integer = body.slice(0, at);
        decimals = last + fraction;
      }
      // What is left must be cleanly grouped, or this is not a plain number.
      if (/[.,]/.test(integer)) {
        if (!/^\d{1,3}(?:\.\d{3})+$/.test(integer) && !/^\d{1,3}(?:,\d{3})+$/.test(integer)) return original;
        integer = integer.replace(/[.,]/g, '');
      }
    }
    return sign + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + decimals;
  }

  function effectiveColumnCount(requestedColumns, viewportWidth) {
    const requested = Math.max(1, Math.min(4, Number(requestedColumns) || 3));
    const width = Number(viewportWidth) || window.innerWidth || 0;
    if (width <= MOBILE_MAX_WIDTH) return 1;
    if (width <= TABLET_MAX_WIDTH) return Math.min(2, requested);
    return requested;
  }

  function splitBadgeItems(value) {
    return String(value || '')
      .split(/\s*(?:\n|;|,)\s*/g)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function normalizeAbsoluteHttpUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      return '';
    }
    return '';
  }

  /* Boolean-ish values render as friendly pills for `renderAs: 'badge'`
   * fields (for example Bid Review), without touching name-valued badges. */
  function badgeText(value) {
    const raw = String(value || '').trim();
    if (/^true$/i.test(raw)) return 'Yes';
    if (/^false$/i.test(raw)) return 'No';
    return raw;
  }

  function badgeItemsFor(meta, result) {
    if (result && Array.isArray(result.badges) && result.badges.length) {
      return result.badges.map(badgeText);
    }
    if (meta.renderAs === 'badge-list') return splitBadgeItems(result && result.value);
    if (meta.renderAs === 'badge') return result && result.value ? [badgeText(result.value)] : [];
    return [];
  }

  function buildTag(text) {
    return el('span', {
      className: 'sncrm-tag',
      text
    });
  }

  function renderedValue(result) {
    return result && result.found ? String(result.value || '') : '';
  }

  /* The value on one line of plain text, as the cards show it. */
  function displayText(meta, result) {
    const value = renderedValue(result);
    const badges = value ? badgeItemsFor(meta, result) : [];
    // Pills may contain commas themselves.
    if (badges.length) return badges.join('; ');
    return meta.renderAs === 'number' ? formatNumber(value) : value;
  }

  /* The value as text to compare between visits. ServiceNow does not always
   * list pills in the same order. */
  function comparableText(meta, result) {
    const badges = renderedValue(result) ? badgeItemsFor(meta, result) : [];
    return badges.length ? badges.sort().join('; ') : displayText(meta, result);
  }

  /* "in 3 days", "overdue 2 days", … or null for anything but a deadline. */
  function countdownOf(meta, value) {
    const { parseSnDate, daysUntil, countdownTone, countdownLabel } = self.SNCRM.dates;
    const date = meta.countdown ? parseSnDate(value) : null;
    if (!date) return null;
    const days = daysUntil(date);
    return { days, tone: countdownTone(days), text: countdownLabel(days) };
  }

  function countdownBadge(meta, value) {
    const countdown = countdownOf(meta, value);
    return countdown && el('span', {
      className: `sncrm-badge sncrm-badge-${countdown.tone}`,
      text: countdown.text,
      attrs: { title: `${meta.label}: ${countdown.text}` }
    });
  }

  /* A field's name, as a button that leads to the field on the form. */
  function buildJumpButton() {
    return el('button', {
      className: 'sncrm-jump',
      attrs: { type: 'button', title: 'Go to this field on the form' }
    });
  }

  /* `change`: { from, since }, or nothing when the field is as it was. Long
   * text is not kept, so there `from` is not text. */
  function describeChange({ from, since }) {
    const when = `your last visit, ${new Date(since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
    if (typeof from !== 'string') return { text: 'Changed', title: `Changed since ${when}` };
    if (!from) return { text: 'Changed, was empty', title: `Empty at ${when}` };
    return { text: `Changed from ${from}`, title: `“${from}” at ${when}` };
  }

  /* Shows, updates or removes the "Changed" mark, placed right after `anchor`. */
  function markChange(block, anchor, change) {
    let mark = block._sncrmChangedEl;
    if (!change) {
      if (mark) mark.remove();
      block._sncrmChangedEl = null;
      return;
    }
    if (!mark) {
      mark = el('div', { className: 'sncrm-changed' });
      block._sncrmChangedEl = mark;
      anchor.after(mark);
    }
    const { text, title } = describeChange(change);
    mark.textContent = text;
    mark.title = title;
  }

  function ensureCardNodes(card) {
    let label = card && card._sncrmLabelEl;
    let valueRow = card && card._sncrmValueEl;
    if (label instanceof Element && valueRow instanceof Element) {
      return { label, valueRow };
    }
    const labelRow = el('div', { className: 'sncrm-card-label' });
    label = buildJumpButton();
    labelRow.append(label);
    valueRow = el('div', { className: 'sncrm-card-value' });
    card.replaceChildren(labelRow, valueRow);
    card._sncrmLabelEl = label;
    card._sncrmValueEl = valueRow;
    return { label, valueRow };
  }

  function updateCard(card, meta, result, change) {
    const value = renderedValue(result);
    const badgeItems = badgeItemsFor(meta, result);
    const { label, valueRow } = ensureCardNodes(card);
    label.textContent = meta.label;
    card.dataset.sncrmField = meta.key;
    valueRow.className = 'sncrm-card-value' + (value ? '' : ' is-empty');
    valueRow.replaceChildren();
    markChange(card, valueRow, change);

    if (!value) {
      valueRow.textContent = '—';
      card.setAttribute('aria-label', `${meta.label}: not available`);
      return card;
    }

    card.removeAttribute('aria-label');
    if (badgeItems.length) {
      valueRow.classList.add('is-tags');
      badgeItems.forEach((item) => valueRow.append(buildTag(item)));
    } else if (meta.renderAs === 'date') {
      const text = el('span', { className: 'sncrm-date-text', text: value });
      valueRow.append(text);
      const badge = countdownBadge(meta, value);
      if (badge) valueRow.append(badge);
    } else if (meta.renderAs === 'link') {
      const href = normalizeAbsoluteHttpUrl(value);
      const link = el('a', {
        className: 'sncrm-link',
        text: value,
        attrs: { href: href || '#', target: '_blank', rel: 'noopener', title: value }
      });
      if (href) {
        link.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          window.open(href, '_blank', 'noopener');
        });
      }
      valueRow.append(link);
    } else if (meta.renderAs === 'number') {
      valueRow.textContent = formatNumber(value);
      valueRow.classList.add('sncrm-num');
    } else {
      valueRow.textContent = value;
    }

    return card;
  }

  function buildCard(meta, result, change) {
    return updateCard(el('div', { className: 'sncrm-card' }), meta, result, change);
  }

  function gridSpanFor(meta, item, columns) {
    const rawSpan = item && Number.isFinite(item.span) ? Math.round(item.span) : (meta && meta.renderAs === 'markdown' ? columns : 1);
    return Math.max(1, Math.min(columns, rawSpan));
  }

  function applyGridSpan(node, span) {
    if (!node) return;
    if (span > 1) node.style.gridColumn = `span ${span}`;
    else node.style.gridColumn = '';
  }

  function normalizeLayoutItems(layout, selectedKeys, columns) {
    const keys = Array.isArray(selectedKeys) ? selectedKeys : [];
    const selectedSet = new Set(keys);
    if (!Array.isArray(layout)) {
      return keys.map((key) => ({ type: 'field', key, span: byKey[key] && byKey[key].renderAs === 'markdown' ? columns : 1 }));
    }

    const out = [];
    const seen = new Set();
    for (const item of layout) {
      if (!item) continue;
      if (item.type === 'empty') {
        out.push({ type: 'empty', id: item.id || '', span: 1 });
        continue;
      }
      if (item.type !== 'field' || !selectedSet.has(item.key) || seen.has(item.key)) continue;
      seen.add(item.key);
      out.push({ type: 'field', key: item.key, span: item.span });
    }
    for (const key of keys) {
      if (seen.has(key)) continue;
      out.push({ type: 'field', key, span: byKey[key] && byKey[key].renderAs === 'markdown' ? columns : 1 });
    }
    return out;
  }

  function buildSpacer(span) {
    const spacer = el('div', {
      className: 'sncrm-spacer',
      attrs: { 'aria-hidden': 'true' }
    });
    applyGridSpan(spacer, span);
    return spacer;
  }

  function existing() {
    return document.getElementById(PANEL_ID);
  }

  function buildShell({ collapsed, onToggle, onCopy, onRefresh, onConfigure, onPreset, onJump }) {
    const panel = el('section', {
      attrs: {
        id: PANEL_ID,
        role: 'region',
        'aria-label': 'Opportunity overview'
      }
    });
    if (collapsed) panel.classList.add('is-collapsed');

    // Header is a floating toolbar in the top-right corner of the page.
    // Because the panel itself is pointer-events: none, the CRM top bar
    // stays interactive in the empty airspace; only the buttons catch clicks.
    const header = el('div', { className: 'sncrm-header' });

    const toggleBtn = el('button', {
      className: 'sncrm-btn sncrm-btn-toggle',
      text: collapsed ? TOGGLE_SHOW : TOGGLE_HIDE,
      attrs: { type: 'button', 'aria-expanded': String(!collapsed) }
    });
    toggleBtn.addEventListener('click', () => onToggle(toggleBtn));

    const copyBtn = el('button', {
      className: 'sncrm-btn',
      text: 'Copy',
      attrs: { type: 'button', title: 'Copy the overview with a link to this record' }
    });
    copyBtn.addEventListener('click', onCopy);

    const refreshBtn = el('button', {
      className: 'sncrm-btn',
      text: 'Refresh',
      attrs: { type: 'button', title: 'Re-read fields from the page' }
    });
    refreshBtn.addEventListener('click', onRefresh);

    const configBtn = el('button', {
      className: 'sncrm-btn',
      text: 'Configure',
      attrs: { type: 'button', title: 'Open extension options' }
    });
    configBtn.addEventListener('click', onConfigure);

    // Order: secondary actions first, primary toggle last so it anchors
    // visually on the right — the highest-traffic control sits closest to
    // the user's pointer.
    const presets = el('select', {
      className: 'sncrm-presets',
      attrs: { 'aria-label': 'Layout', title: 'Layout', hidden: '' }
    });
    presets.addEventListener('change', () => onPreset(presets.value));
    const facts = el('div', { className: 'sncrm-facts' });
    // Stands in for the key facts there is no room for, and lists them below.
    // As a popover the list closes on Escape or a click elsewhere, and nothing
    // on the page can cover it.
    const more = el('button', { className: 'sncrm-btn sncrm-more', attrs: { type: 'button', hidden: '' } });
    const moreList = el('div', { className: 'sncrm-more-list', attrs: { popover: 'auto' } });
    more.popoverTargetElement = moreList;
    const status = el('div', { className: 'sncrm-status', attrs: { role: 'status' } });
    const beside = el('div', { className: 'sncrm-beside' });
    beside.append(presets, facts, more, status);
    header.append(copyBtn, refreshBtn, configBtn, toggleBtn, beside, moreList);

    // `body` owns layout/scroll/chrome. `content` holds the rendered fields.
    // Rendering wipes `content` only — the resize handle (appended to `body`
    // by attachResize) stays put across every re-render. Without this split
    // the handle would be lost on the first rerenderValues call.
    const body = el('div', { className: 'sncrm-body' });
    const content = el('div', { className: 'sncrm-body-content' });
    content.addEventListener('click', (event) => {
      const key = jumpTargetOf(event);
      if (key) onJump(key);
    });
    body.append(content);
    panel.append(header, body);
    return { panel, body, content, beside, presets, facts, more, moreList, status, toggleBtn };
  }

  /* Which field a click asks to go to. The whole card counts, except its links
   * and buttons, and except the end of a text selection. Long text is there to
   * be read, so only its label counts. */
  function jumpTargetOf(event) {
    const card = event.target.closest('[data-sncrm-field]');
    if (!card) return null;
    const { sncrmField } = card.dataset;
    if (event.target.closest('.sncrm-jump')) return sncrmField;
    if (event.target.closest('a, button') || !card.classList.contains('sncrm-card')) return null;
    const selection = window.getSelection();
    return selection && !selection.isCollapsed && card.contains(selection.anchorNode) ? null : sncrmField;
  }

  function setCollapsed(shell, collapsed) {
    const { panel, body, more, toggleBtn } = shell;
    // Focus inside a part that disappears would fall back to the page.
    if ((collapsed ? body : more).contains(document.activeElement)) toggleBtn.focus();
    panel.classList.toggle('is-collapsed', collapsed);
    toggleBtn.textContent = collapsed ? TOGGLE_SHOW : TOGGLE_HIDE;
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    fitBesideButtons(shell);
  }

  /* Keep everything after the buttons clear of ServiceNow's own controls.
   *
   * Key facts that do not fit move to the list of a "+2" button instead, last
   * ones first. The layout menu and messages are limited by the stylesheet, through
   * --sncrm-room. */
  function fitBesideButtons(shell) {
    const { panel, beside, facts, more, toggleBtn } = shell;
    if (!panel.isConnected) return;
    const { right, top, bottom } = toggleBtn.getBoundingClientRect();
    const { width, endsAt } = self.SNCRM.topBar.freeWidth({ start: right + HEADER_GAP, top, bottom, ignore: panel });
    const room = Math.max(0, Math.floor(width - CLEARANCE));
    beside.style.setProperty('--sncrm-room', `${room}px`);
    beside.classList.toggle('is-cramped', room < MIN_PRESETS_WIDTH);
    followResizeOf(shell, endsAt);

    const all = Array.from(facts.children);
    const tooWide = () => beside.getBoundingClientRect().width > room;
    all.forEach((fact) => { fact.hidden = false; });
    // Out of the row until it is needed. Hiding it would take its focus away.
    more.style.position = 'absolute';
    let shown = all.length;
    while (panel.classList.contains('is-collapsed') && shown > 0 && tooWide()) {
      shown -= 1;
      all[shown].hidden = true;
      more.hidden = false;
      more.style.position = '';
      more.textContent = `+${all.length - shown}`;
    }
    if (shown === all.length || tooWide()) more.hidden = true;
    listMoreFacts(shell, all.slice(shown));
  }

  function listMoreFacts({ more, moreList }, left) {
    more.title = left.map((fact) => Array.from(fact.children, (part) => part.textContent).join(': ')).join('\n');
    more.setAttribute('aria-label', `${left.length} more key ${left.length === 1 ? 'fact' : 'facts'}`);
    moreList.replaceChildren(...left.map((fact) => {
      const copy = fact.cloneNode(true);
      copy.hidden = false;
      return copy;
    }));
    const button = more.getBoundingClientRect();
    if (button.width) moreList.style.left = `${button.left}px`;
    else if (moreList.hidePopover) moreList.hidePopover();
  }

  /* ServiceNow's search field may grow when it is used, so the element that
   * ends the free space is watched. There is one panel at a time, and so one
   * observer. It must stop with the panel: ServiceNow's header stays, and would
   * keep the removed panel in memory. */
  let following = null;

  function followResizeOf(shell, element) {
    if (following && following.shell === shell && following.element === element) return;
    stopFollowing();
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitBesideButtons(shell));
    following = { shell, element, observer };
    observer.observe(element);
  }

  function stopFollowing() {
    if (following) following.observer.disconnect();
    following = null;
  }

  /* A short message beside the buttons, also read out by screen readers. It
   * takes the place of what is there while it shows. */
  function notify(shell, text) {
    const { status } = shell;
    fitBesideButtons(shell);
    clearTimeout(status._sncrmTimer);
    status.textContent = text;
    if (text) status._sncrmTimer = setTimeout(() => { status.textContent = ''; }, 4000);
  }

  /* The choice of layout. With a single layout there is nothing to choose. */
  function renderPresets(shell, all, activeId) {
    shell.presets.hidden = all.length < 2;
    shell.presets.replaceChildren(...all.map(({ id, name }) => new Option(name, id)));
    shell.presets.value = activeId;
  }

  /* Scroll to a field on the form, focus its control and mark it briefly. */
  function revealField(field) {
    const { deepQueryAll } = self.SNCRM.extractors;
    const usable = (node) => !node.disabled && node.type !== 'hidden' && node.tabIndex >= 0;
    const control = [field, ...deepQueryAll(field, 'input, textarea, select, [contenteditable="true"], [role="combobox"]')]
      .find((node) => usable(node) && node.matches('input, textarea, select, [contenteditable="true"], [role="combobox"]')) ||
      deepQueryAll(field, 'button, a[href], [tabindex]').find(usable);
    // ServiceNow's wrappers often have no box of their own (display: contents).
    const hasBox = (node) => node && node.getClientRects().length > 0;
    const box = [field, control].find(hasBox) || field;
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    if (control) control.focus({ preventScroll: true });
    if (typeof box.animate !== 'function') return;
    // An animation leaves no trace on ServiceNow's elements, and works inside
    // shadow roots that our stylesheet does not reach.
    const outline = (alpha) => ({ outline: `3px solid rgba(37, 99, 235, ${alpha})`, outlineOffset: '4px' });
    box.animate([outline(0.9), outline(0.9), outline(0)], { duration: 1800, easing: 'ease-out' });
  }

  /* Two short lines each, because the space is narrow. For a deadline the days
   * left matter most, so they come first and the date moves up to the label. */
  function buildKeyFact(meta, text) {
    const countdown = countdownOf(meta, text);
    const [date, time] = countdown ? text.split(/[ T]/) : [];
    const label = countdown ? `${meta.label} ${date}` : meta.label;
    // On the last day the hour counts too.
    const hour = countdown && [0, 1].includes(countdown.days) && time && !/^0?0:00/.test(time) ? ` ${time.slice(0, 5)}` : '';
    const fact = el('span', { className: 'sncrm-fact' });
    fact.append(
      el('span', { className: 'sncrm-fact-label', text: label }),
      el('span', {
        className: 'sncrm-fact-value' + (countdown ? ` is-${countdown.tone}` : ''),
        text: countdown ? countdown.text + hour : text
      })
    );
    return fact;
  }

  function renderKeyFacts(shell, keys, results) {
    shell.facts.replaceChildren(...(keys || []).flatMap((key) => {
      const meta = byKey[key];
      const text = meta ? displayText(meta, results[key]) : '';
      return text ? [buildKeyFact(meta, text)] : [];
    }));
    fitBesideButtons(shell);
  }

  function renderSkeleton(content, count = 6) {
    renderStateByContent.delete(content);
    content.replaceChildren();
    for (let i = 0; i < count; i++) {
      const row = el('div', { className: 'sncrm-skel-row' });
      const a = el('div', { className: 'sncrm-skel' });
      const b = el('div', { className: 'sncrm-skel' });
      a.style.width = `${50 + (i % 3) * 15}%`;
      b.style.width = `${60 + ((i + 1) % 4) * 10}%`;
      row.append(a, b);
      content.append(row);
    }
  }

  function renderEmpty(content, message, detail) {
    renderStateByContent.delete(content);
    content.replaceChildren();
    content.append(el('div', {
      className: 'sncrm-empty',
      text: message || 'Nothing to show.'
    }));
    if (detail) {
      content.append(el('div', {
        className: 'sncrm-empty-detail',
        text: detail
      }));
    }
  }

  const DESCRIPTION_COPY_LABEL = 'Copy';
  const DESCRIPTION_COPIED_LABEL = 'Copied';

  /* Copy button for the Description markdown block ("expanded view"). Reads
   * the raw source stashed on the block, resolves the current
   * descriptionCopyFormat setting at click time, and reports back with a
   * brief label swap. */
  function bindDescriptionCopy(block, button) {
    button.addEventListener('click', () => {
      const value = block && block._sncrmValue;
      if (value == null) return;
      const settingsPromise = (self.SNCRM.storage && typeof self.SNCRM.storage.get === 'function')
        ? self.SNCRM.storage.get()
        : Promise.resolve({ descriptionCopyFormat: 'markdown' });
      settingsPromise
        .then((settings) => self.SNCRM.clipboard.copyDescription(
          value,
          settings && settings.descriptionCopyFormat,
          self.SNCRM.markdown && self.SNCRM.markdown.render
        ))
        .catch(() => false)
        .then((ok) => {
          if (!ok) return;
          button.textContent = DESCRIPTION_COPIED_LABEL;
          if (button._sncrmCopyTimer) clearTimeout(button._sncrmCopyTimer);
          button._sncrmCopyTimer = setTimeout(() => {
            button.textContent = DESCRIPTION_COPY_LABEL;
          }, 1200);
        });
    });
  }

  function ensureMarkdownNodes(block, withCopy) {
    let head = block && block._sncrmHeadEl;
    let body = block && block._sncrmBodyEl;
    let copyBtn = block && block._sncrmCopyBtn;
    if (!(head instanceof Element) || !(body instanceof Element)) {
      head = el('div', { className: 'sncrm-md-label' });
      head._sncrmLabelTextEl = buildJumpButton();
      head.append(head._sncrmLabelTextEl);
      body = el('div', { className: 'sncrm-md-body' });
      block.replaceChildren(head, body);
      block._sncrmHeadEl = head;
      block._sncrmBodyEl = body;
    }
    if (withCopy && !(copyBtn instanceof Element)) {
      copyBtn = el('button', {
        className: 'sncrm-md-copy',
        text: DESCRIPTION_COPY_LABEL,
        attrs: {
          type: 'button',
          'aria-label': 'Copy Description',
          title: 'Copy Description'
        }
      });
      head.append(copyBtn);
      block._sncrmCopyBtn = copyBtn;
      bindDescriptionCopy(block, copyBtn);
    } else if (!withCopy && copyBtn instanceof Element) {
      copyBtn.remove();
      block._sncrmCopyBtn = null;
    }
    return { head, body };
  }

  function updateMarkdownBlock(block, meta, value, opts) {
    const autoHeight = !!(opts && opts.autoHeight);
    const { head, body } = ensureMarkdownNodes(block, meta.key === 'description');
    block.className = `sncrm-md sncrm-md-${meta.key}` + (autoHeight ? ' is-auto-height' : '');
    block.dataset.sncrmField = meta.key;
    head._sncrmLabelTextEl.textContent = meta.label;
    markChange(block, head._sncrmLabelTextEl, opts && opts.change);
    block._sncrmValue = value;
    body.className = 'sncrm-md-body' + (value ? '' : ' is-empty');
    if (value) {
      body.innerHTML = self.SNCRM.markdown.render(value);
    } else {
      body.textContent = `No ${meta.label.toLowerCase()} provided`;
    }
    return block;
  }

  function buildMarkdownBlock(meta, value, opts) {
    return updateMarkdownBlock(el('section'), meta, value, opts);
  }

  function itemId(item, index) {
    if (item && item.type === 'field') return `field:${item.key}`;
    return `empty:${item && item.id ? item.id : index}`;
  }

  function fieldSnapshot(meta, result, span, autoHeight, change) {
    return {
      span,
      change: change ? JSON.stringify(change) : '',
      autoHeight: !!autoHeight,
      value: renderedValue(result),
      badges: badgeItemsFor(meta, result),
      // Countdown text goes stale at midnight even when the date is unchanged.
      day: meta.countdown ? new Date().toDateString() : ''
    };
  }

  function sameFieldSnapshot(a, b) {
    if (!a || !b) return false;
    if (a.change !== b.change) return false;
    if (a.span !== b.span || a.autoHeight !== b.autoHeight || a.value !== b.value || a.day !== b.day) return false;
    const aBadges = a.badges || [];
    const bBadges = b.badges || [];
    if (aBadges.length !== bBadges.length) return false;
    for (let i = 0; i < aBadges.length; i++) {
      if (aBadges[i] !== bBadges[i]) return false;
    }
    return true;
  }

  function syncGridChildren(grid, nextNodes) {
    let cursor = grid.firstChild;
    for (const node of nextNodes) {
      if (node === cursor) {
        cursor = cursor.nextSibling;
        continue;
      }
      grid.insertBefore(node, cursor);
    }
    while (cursor) {
      const next = cursor.nextSibling;
      grid.removeChild(cursor);
      cursor = next;
    }
  }

  /* All fields render into a single grid in the user's selected order.
   * Short-form fields occupy one column; long-form (markdown) fields span
   * the full row via `grid-column: 1 / -1` in CSS. This lets the user
   * interleave them — e.g. place Description above Status. */
  function renderValues(content, selectedKeys, results, opts) {
    const keys = Array.isArray(selectedKeys) ? selectedKeys : [];
    if (!keys.length) {
      renderStateByContent.delete(content);
      content.replaceChildren();
      content.append(el('div', {
        className: 'sncrm-empty',
        text: 'No fields selected. Open Configure to choose fields.'
      }));
      return;
    }
    const requestedColumns = (opts && opts.columns) || 3;
    const columns = effectiveColumnCount(requestedColumns);
    const autoHeight = !!(opts && opts.descriptionAutoHeight);
    const layoutItems = normalizeLayoutItems(opts && opts.layout, keys, requestedColumns);

    let state = renderStateByContent.get(content);
    let grid = state && state.grid;
    if (!(grid instanceof Element) || grid.parentNode !== content) {
      grid = el('div', { className: 'sncrm-cards' });
      state = { grid, items: new Map() };
      renderStateByContent.set(content, state);
      content.replaceChildren(grid);
    } else if (content.firstChild !== grid || content.childNodes.length !== 1) {
      content.replaceChildren(grid);
    }
    grid.style.setProperty('--sncrm-columns', String(columns));
    const prevItems = state.items || new Map();
    const nextItems = new Map();
    const nextNodes = [];

    for (let index = 0; index < layoutItems.length; index++) {
      const item = layoutItems[index];
      const id = itemId(item, index);
      if (item.type === 'empty') {
        const span = 1;
        const prev = prevItems.get(id);
        const spacer = prev && prev.type === 'empty'
          ? prev.node
          : buildSpacer(span);
        applyGridSpan(spacer, span);
        nextItems.set(id, { type: 'empty', node: spacer, span });
        nextNodes.push(spacer);
        continue;
      }
      const meta = byKey[item.key];
      if (!meta) continue;
      const result = results[item.key];
      const span = gridSpanFor(meta, item, columns);
      const prev = prevItems.get(id);
      const change = opts && opts.changes ? opts.changes[item.key] : null;
      const snapshot = fieldSnapshot(meta, result, span, autoHeight, change);
      if (meta.renderAs === 'markdown') {
        const block = prev && prev.type === 'field' && prev.node.tagName === 'SECTION'
          ? prev.node
          : buildMarkdownBlock(meta, snapshot.value, { autoHeight, change });
        if (!prev || prev.type !== 'field' || !sameFieldSnapshot(prev.snapshot, snapshot)) {
          updateMarkdownBlock(block, meta, snapshot.value, { autoHeight, change });
        }
        applyGridSpan(block, span);
        nextItems.set(id, { type: 'field', node: block, snapshot });
        nextNodes.push(block);
      } else {
        const card = prev && prev.type === 'field' && prev.node.tagName === 'DIV'
          ? prev.node
          : buildCard(meta, result, change);
        if (!prev || prev.type !== 'field' || !sameFieldSnapshot(prev.snapshot, snapshot)) {
          updateCard(card, meta, result, change);
        }
        applyGridSpan(card, span);
        nextItems.set(id, { type: 'field', node: card, snapshot });
        nextNodes.push(card);
      }
    }

    syncGridChildren(grid, nextNodes);
    state.items = nextItems;
  }

  /* Mount as a fixed banner ABOVE the native ServiceNow header.
   *
   * The SN chrome (header, search, menu) lives inside a shadow-DOM web
   * component (macroponent-*) which is typically position:fixed / inset:0 or
   * occupies 100vh. A plain body padding-top therefore has no effect — we
   * must actively shift every non-banner sibling down by the banner's
   * height and compress its effective height.
   *
   * We do this via inline style on each body child:
   *   - margin-top: h  (flow layout)
   *   - top: h         (position:fixed/absolute anchored to viewport)
   *   - height: calc(100vh - h)  (100vh fills shrink to fit)
   * A MutationObserver re-applies when SN inserts new body children.
   * All inline overrides are tagged with data-sncrm-shifted so teardown can
   * restore pristine styles.
   *
   * A ResizeObserver keeps the shift in sync with the banner's height when
   * it collapses/expands or the user resizes the body. */
  /* Push the ServiceNow app body down via an injected stylesheet. Inline
   * styles on the macroponent element are fragile: the tag is a custom
   * element (default display: inline in older engines) and SN may rewrite
   * its style attribute on render. A stylesheet in <head> using `!important`
   * wins reliably and applies to any future replacement of the same node.
   *
   * Selector strategy: SN's top-level app is a `<macroponent-*>` element
   * with `app-id` and `macroponent-namespace` attributes. Targeting those
   * attributes matches the app root without hardcoding its tag name. */
  /* Reserve room for the banner's collapsed header via a fixed body
   * margin-top (55px). The banner itself is position:fixed at the top, so
   * when expanded it overlays the CRM content below the header — without
   * shifting anything further. `left: 73px` on the banner keeps the SN left
   * sidebar fully visible at all times, even during expansion.
   *
   * CSS vars:
   *   --sncrm-topbar-height  collapsed banner height (= body margin-top)
   *   --sncrm-sidebar-width  left offset of the banner so the SN sidebar
   *                          remains uncovered
   * Both are defined at :root so downstream overrides (future settings,
   * responsive tweaks) can redefine them without touching JS. */
  const TOPBAR_VAR = '--sncrm-topbar-height';
  const SIDEBAR_VAR = '--sncrm-sidebar-width';
  const TOPBAR_DEFAULT = 55;
  const SIDEBAR_DEFAULT = 73;
  const SHIFT_STYLE_ID = 'sncrm-shift-style';

  function ensureShiftStyle() {
    let style = document.getElementById(SHIFT_STYLE_ID);
    if (style) return style;
    style = document.createElement('style');
    style.id = SHIFT_STYLE_ID;
    // The panel is pointer-events:none and the body has its own margin-top,
    // so the CRM top bar stays fully usable. We only publish the CSS vars
    // here so stylesheets/settings can consume them.
    style.textContent = `
      :root {
        ${TOPBAR_VAR}: ${TOPBAR_DEFAULT}px;
        ${SIDEBAR_VAR}: ${SIDEBAR_DEFAULT}px;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    return style;
  }

  function removeShiftStyle() {
    const s = document.getElementById(SHIFT_STYLE_ID);
    if (s && s.parentNode) s.parentNode.removeChild(s);
  }

  function mountInto(panel) {
    panel.style.position = 'fixed';
    panel.style.top = '0';
    panel.style.left = '0';
    panel.style.right = '0';
    panel.style.zIndex = '2147483000';
    panel.style.margin = '0';
    document.body.insertBefore(panel, document.body.firstChild);
    ensureShiftStyle();

    log.debug('mounted as top banner');
    return document.body;
  }

  function remove() {
    stopFollowing();
    const e = existing();
    if (e && e.parentNode) e.parentNode.removeChild(e);
    removeShiftStyle();
  }

  /* Bottom-edge drag handle. Drag changes the body's max-height — the body
   * is the scroll container; the panel itself is transparent and size-less.
   * Height stored as percent of viewport so it stays sensible across
   * resolutions. */
  function attachResize(shell, initialPercent, onChange) {
    const { panel, body } = shell;
    // De-dup: remount paths may call attachResize more than once. Drop any
    // stale handle from a previous attach so we don't stack them.
    body.querySelectorAll('.sncrm-resize-handle').forEach((n) => n.remove());
    const handle = el('div', {
      className: 'sncrm-resize-handle',
      attrs: { 'aria-label': 'Resize overview panel', role: 'separator', tabindex: '0' }
    });
    body.append(handle);

    const applyHeight = (pct) => {
      const clamped = Math.max(15, Math.min(90, pct));
      body.style.maxHeight = `calc(${clamped}vh - var(${TOPBAR_VAR}, ${TOPBAR_DEFAULT}px))`;
      return clamped;
    };
    let currentPercent = applyHeight(initialPercent);

    let dragging = false;
    let startY = 0;
    let startPct = currentPercent;
    let moveFrameHandle = null;
    let pendingPercent = null;

    const flushPendingHeight = () => {
      if (pendingPercent == null) return currentPercent;
      currentPercent = applyHeight(pendingPercent);
      pendingPercent = null;
      return currentPercent;
    };

    const clearPendingHeight = () => {
      if (moveFrameHandle != null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(moveFrameHandle);
      }
      moveFrameHandle = null;
      pendingPercent = null;
    };

    // Drag events can outpace paint on slower machines; keep only the latest
    // requested height and collapse DOM writes to one per animation frame.
    const scheduleHeight = (pct) => {
      pendingPercent = pct;
      if (moveFrameHandle != null) return;
      if (typeof requestAnimationFrame !== 'function') {
        flushPendingHeight();
        return;
      }
      moveFrameHandle = requestAnimationFrame(() => {
        moveFrameHandle = null;
        flushPendingHeight();
      });
    };

    const onMove = (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      const vh = window.innerHeight || 1;
      const nextPct = startPct + (dy / vh) * 100;
      scheduleHeight(nextPct);
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
      const clamped = flushPendingHeight();
      if (onChange) onChange(clamped);
    };
    handle.addEventListener('pointerdown', (e) => {
      if (panel.classList.contains('is-collapsed')) return;
      dragging = true;
      startY = e.clientY;
      clearPendingHeight();
      startPct = currentPercent;
      document.body.style.userSelect = 'none';
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      e.preventDefault();
    });
    // Keyboard nudge (±5 %).
    handle.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      clearPendingHeight();
      const next = applyHeight(currentPercent + (e.key === 'ArrowDown' ? 5 : -5));
      currentPercent = next;
      if (onChange) onChange(next);
      e.preventDefault();
    });
    return {
      // Follow a height saved elsewhere without rebuilding the handle, which
      // would drop keyboard focus mid-adjustment.
      setPercent(pct) {
        if (!dragging) currentPercent = applyHeight(pct);
      },
      detach() {
        clearPendingHeight();
        dragging = false;
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        handle.remove();
      }
    };
  }

  NS.ui = {
    buildShell, setCollapsed, notify, renderSkeleton, renderEmpty, renderValues, renderKeyFacts,
    fitBesideButtons, renderPresets, revealField, displayText, comparableText, mountInto, existing, remove, attachResize, effectiveColumnCount
  };
})(typeof self !== 'undefined' ? self : globalThis);
