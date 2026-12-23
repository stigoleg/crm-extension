/* Named layouts ("presets").
 *
 * The settings always hold the layout in use: `fieldLayout` and `columns`.
 * A preset is a stored copy of those two. Leaving a layout saves the copy,
 * choosing one copies it back, so nothing that draws the panel has to know
 * about presets.
 *
 * Until there is a second layout, the first exists only in the settings. Each
 * preset has a sync item of its own, in a short form, because Chrome allows
 * 8 KB per item: { name, order, columns, items: ['account:1', '-', …] }. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const { PRESET_KEY_PREFIX } = NS.constants;
  const { fieldLayout, extensionContext } = NS;
  const log = NS.log.make('presets');
  const MAX_PRESETS = 10;
  const MAX_NAME_LENGTH = 40;
  const DEFAULT_NAME = 'My layout';
  const DEFAULT_COLUMNS = 3;
  const EMPTY_CELL = '-';
  const TEAMS = Object.freeze(['APPS', 'DPS', 'Advisory']);
  const TEMPLATE_START = ['account', 'opportunity_name', 'stage', 'due_date', 'close_date', 'bid_room'];
  const TEMPLATE_END = ['description', 'next_step'];

  function compact(layout) {
    return layout.map((item) => (item.type === 'empty' ? EMPTY_CELL : `${item.key}:${item.span}`));
  }

  function expand(items, columns) {
    return fieldLayout.normalize(items.flatMap((item) => {
      if (item === EMPTY_CELL) return [{ type: 'empty' }];
      // The key itself may contain a colon: `detected:partner_focus:2`.
      const match = typeof item === 'string' ? /^(.+):(\d+)$/.exec(item) : null;
      if (!match) return [];
      return [{ type: 'field', key: NS.fieldRegistry.canonicalKey(match[1]), span: Number(match[2]) }];
    }), columns);
  }

  function cleanName(name) {
    return String(name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  }

  function uniqueName(name, others) {
    const taken = new Set(others.map((preset) => preset.name));
    if (!taken.has(name)) return name;
    const base = name.replace(/ \d+$/, '').slice(0, MAX_NAME_LENGTH - 3);
    let number = 2;
    while (taken.has(`${base} ${number}`)) number += 1;
    return `${base} ${number}`;
  }

  function parse(id, raw) {
    if (!raw || typeof raw.name !== 'string' || !Array.isArray(raw.items)) return null;
    const columns = [2, 3, 4].includes(raw.columns) ? raw.columns : DEFAULT_COLUMNS;
    return {
      id,
      name: cleanName(raw.name) || DEFAULT_NAME,
      order: Number.isFinite(raw.order) ? raw.order : 0,
      columns,
      layout: expand(raw.items, columns)
    };
  }

  function itemFor({ id, name, order, columns, layout }) {
    return { [PRESET_KEY_PREFIX + id]: { name, order, columns, items: compact(layout) } };
  }

  async function readStored() {
    try {
      const items = await chrome.storage.sync.get(null);
      return Object.keys(items)
        .filter((key) => key.startsWith(PRESET_KEY_PREFIX))
        .map((key) => parse(key.slice(PRESET_KEY_PREFIX.length), items[key]))
        .filter(Boolean);
    } catch (error) {
      if (!extensionContext.isInvalidated(error)) log.error('read failed, showing one layout', error);
      return [];
    }
  }

  /* All layouts in order, and the one in use, which is always among them. */
  async function list() {
    const [settings, all] = await Promise.all([NS.storage.get(), readStored()]);
    let active = all.find((preset) => preset.id === settings.activePreset);
    if (!active) {
      active = { id: settings.activePreset, name: uniqueName(DEFAULT_NAME, all), order: 0 };
      all.push(active);
    }
    // The settings are newer than the stored copy.
    active.columns = settings.columns;
    active.layout = settings.fieldLayout;
    all.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    return { all, active };
  }

  /* Put a layout in use. `items` are saved in the same write, so no other page
   * ever sees one without the other. */
  function activate(preset, items) {
    return NS.storage.set({
      activePreset: preset.id,
      columns: preset.columns,
      fieldLayout: preset.layout,
      selectedFields: fieldLayout.keysOf(preset.layout)
    }, items);
  }

  async function switchTo(id) {
    const { all, active } = await list();
    const target = all.find((preset) => preset.id === id);
    if (!target) return false;
    if (target !== active) await activate(target, itemFor(active));
    return true;
  }

  function templateFor(team) {
    const keys = NS.fieldRegistry.STATIC_FIELDS
      .filter((field) => field.group === `${team} Status`)
      .map((field) => field.key);
    return fieldLayout.fromKeys([...TEMPLATE_START, ...keys, ...TEMPLATE_END], DEFAULT_COLUMNS);
  }

  /* Add a layout and put it in use. `source` is a team name, or anything else
   * for a copy of the layout in use. */
  async function create(source) {
    const { all, active } = await list();
    if (all.length >= MAX_PRESETS) return false;
    const fromTeam = TEAMS.includes(source);
    const preset = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: uniqueName(fromTeam ? source : active.name, all),
      order: Math.max(...all.map((other) => other.order)) + 1,
      columns: fromTeam ? DEFAULT_COLUMNS : active.columns,
      layout: fromTeam ? templateFor(source) : active.layout
    };
    await activate(preset, { ...itemFor(active), ...itemFor(preset) });
    return true;
  }

  async function rename(id, name) {
    const { all } = await list();
    const preset = all.find((other) => other.id === id);
    const wanted = cleanName(name);
    if (!preset || !wanted || wanted === preset.name) return;
    const others = all.filter((other) => other !== preset);
    await NS.storage.set({}, itemFor({ ...preset, name: uniqueName(wanted, others) }));
  }

  async function remove(id) {
    const { all, active } = await list();
    const index = all.findIndex((preset) => preset.id === id);
    if (index === -1 || all.length < 2) return;
    if (all[index] === active) await activate(all[index - 1] || all[index + 1], {});
    await chrome.storage.sync.remove(PRESET_KEY_PREFIX + id);
  }

  NS.presets = { MAX_PRESETS, list, switchTo, create, rename, remove };
})(typeof self !== 'undefined' ? self : globalThis);
