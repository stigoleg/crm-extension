/* The arrangement of fields in the panel: a list of
 *   { type: 'field', key, span }  and  { type: 'empty', id, span: 1 }.
 * Pure functions, used by storage, the settings page and the content script. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const MAX_COLUMNS = 4;
  const MAX_KEY_FACTS = 4;
  const FULL_WIDTH_KEYS = new Set(['description', 'next_step', 'apps_comments']);

  /* Backwards-compatibility: the first registry used camelCase keys. Map old
   * selections to their current canonical column names so user settings
   * survive the upgrade. */
  const LEGACY_KEY_MAP = Object.freeze({
    name: 'opportunity_name',
    dueDate: 'due_date',
    closeDate: 'close_date',
    appsStatus: 'apps_status',
    appsClientOwner: 'apps_client_developer',
    appsCommunity: 'apps_community',
    appsOpportunityManager: 'apps_opportunity_manager',
    appsOpportunityTeam: 'apps_opportunity_team',
    nextStep: 'next_step',
    shortDescription: 'short_description',
    assignedTo: 'opportunity_owner',
    appsDealType: 'contract_category',
    appsRegion: 'region',
    workNotes: 'work_notes',
    createdOn: 'sys_created_on',
    updatedOn: 'sys_updated_on'
  });

  function normalizeSpan(span, fallback) {
    const value = Number.isFinite(span) ? Math.round(span) : fallback;
    return Math.max(1, Math.min(MAX_COLUMNS, value || 1));
  }

  function defaultSpan(key, columns) {
    return FULL_WIDTH_KEYS.has(key) ? columns : 1;
  }

  function normalizeKeys(keys) {
    return Array.from(new Set(
      (keys || []).filter((k) => typeof k === 'string').map((k) => LEGACY_KEY_MAP[k] || k)
    ));
  }

  function fromKeys(keys, columns) {
    return (keys || []).map((key) => ({ type: 'field', key, span: defaultSpan(key, columns) }));
  }

  /* The field keys of a layout, in order and without repeats. */
  function keysOf(layout) {
    return Array.from(new Set(
      (layout || [])
        .filter((item) => item && item.type === 'field' && typeof item.key === 'string')
        .map((item) => item.key)
    ));
  }

  /* Accept stored data of any age and return a well-formed layout. */
  function normalize(items, columns) {
    const out = [];
    const seen = new Set();
    let emptyIndex = 0;
    for (const raw of items || []) {
      if (!raw) continue;
      const item = typeof raw === 'string' ? { key: raw } : raw;
      if (item.type === 'empty') {
        out.push({
          type: 'empty',
          id: typeof item.id === 'string' && item.id ? item.id : `empty-${emptyIndex++}`,
          span: 1
        });
        continue;
      }
      const key = typeof item.key === 'string' ? (LEGACY_KEY_MAP[item.key] || item.key) : '';
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ type: 'field', key, span: normalizeSpan(item.span, defaultSpan(key, columns)) });
    }
    return out;
  }

  /* Every field the panel needs to read: the cards, plus the key facts that
   * show while it is collapsed. */
  function wantedKeys(settings) {
    return Array.from(new Set([
      ...((settings && settings.selectedFields) || []),
      ...((settings && settings.collapsedFields) || [])
    ]));
  }

  /* Fields found on the page start out as `detected:<name>`. Once the static
   * registry learns a field, settings must follow it to its permanent key.
   * Returns the settings to save, or null when nothing changes. */
  function migrationPatch(settings, registry) {
    if (!settings || !Array.isArray(settings.fieldLayout)) return null;
    const seen = new Set();
    const fieldLayout = [];
    for (const item of settings.fieldLayout) {
      if (!item) continue;
      if (item.type !== 'field') {
        fieldLayout.push(item);
        continue;
      }
      const key = registry.canonicalKey(item.key);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      fieldLayout.push(key === item.key ? item : { ...item, key });
    }
    const patch = {
      fieldLayout,
      selectedFields: keysOf(fieldLayout),
      collapsedFields: Array.from(new Set((settings.collapsedFields || []).map(registry.canonicalKey)))
    };
    const changed = Object.keys(patch).some((name) => (
      JSON.stringify(patch[name]) !== JSON.stringify(settings[name] || [])
    ));
    return changed ? patch : null;
  }

  /* Detected fields in use must stay known even when this computer has not
   * seen them on a page yet: settings sync between computers, discoveries
   * do not. */
  function withWantedDetected(fields, settings, registry) {
    const out = Array.isArray(fields) ? fields.slice() : [];
    const known = new Set(out.map((field) => field && field.key));
    for (const key of wantedKeys(settings)) {
      if (!registry.isDetectedKey(key) || known.has(key)) continue;
      out.push(registry.createDetectedField({
        key,
        serviceNowName: registry.serviceNowNameFromDetectedKey(key)
      }));
    }
    return out;
  }

  NS.fieldLayout = {
    MAX_COLUMNS,
    MAX_KEY_FACTS,
    fromKeys,
    keysOf,
    migrationPatch,
    normalize,
    normalizeKeys,
    wantedKeys,
    withWantedDetected
  };
})(typeof self !== 'undefined' ? self : globalThis);
