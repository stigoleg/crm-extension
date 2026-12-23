'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openOptions, openRecord, recordHtml, recordUrl, RECORD_A, RECORD_B } = require('./helpers/page');

const PREFIX = 'sncrm.visit.v1.';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = 1_800_000_000_000;
const FIELDS = layout('account', 'stage', 'region', 'communities', 'description');
const pills = (...items) => `<div name="communities">${items.map((i) => `<button class="now-pill-button">${i}</button>`).join('')}</div>`;
const text = (value) => `<textarea name="description">${value}</textarea>`;
const BASE = { region: 'Oslo', communities: pills('Cloud', 'Energy'), description: text('Secret scope of work') };

const marks = (page) => Object.fromEntries(page.$$('[data-sncrm-field]').flatMap((card) => {
  const mark = card.querySelector('.sncrm-changed');
  return mark ? [[card.dataset.sncrmField, mark.textContent]] : [];
}));
const history = (local) => Object.keys(local).filter((k) => k.startsWith(PREFIX));

const show = (page, state) => {
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
  page.document.dispatchEvent(new page.window.Event('visibilitychange'));
};

/* Opens a record at a time in minutes after the first visit, stays a while and
 * leaves. Storage carries over from one visit to the next. */
async function visit(local, minutes, fields = {}, { stay = 60_000, settings = {}, url, during } = {}) {
  const page = openRecord({
    body: recordHtml({ ...BASE, ...fields }),
    settings: { fieldLayout: FIELDS, ...settings },
    local,
    url,
    clock: { start: T0 + minutes * MINUTE }
  });
  await page.tick(stay);
  if (during) await during(page);
  const seen = marks(page);
  page.close();
  return seen;
}

test('the first visit marks nothing and keeps long text only as a fingerprint', async () => {
  const local = {};
  assert.deepEqual(await visit(local, 0), {});
  const [key] = history(local);
  assert.equal(key, `${PREFIX}thehub.soprasteria.com/${RECORD_A}`);
  const stored = JSON.stringify(local[key]);
  assert.match(stored, /Proposal/);
  assert.doesNotMatch(stored, /Secret|scope of work/);
});

test('a later visit marks what changed and shows what it was', async () => {
  const local = {};
  await visit(local, 0);
  const seen = await visit(local, 600, { stage: 'Won', region: '', description: text('New scope') });
  assert.deepEqual(seen, {
    stage: 'Changed from Proposal',
    region: 'Changed from Oslo',
    description: 'Changed'
  });
});

test('a field that was empty before says so', async () => {
  const local = {};
  await visit(local, 0, { region: '' });
  assert.deepEqual(await visit(local, 600, { region: 'Oslo' }), { region: 'Changed, was empty' });
});

test('reloading keeps the marks; the visit after that starts clean', async () => {
  const local = {};
  await visit(local, 0);
  await visit(local, 600, { stage: 'Won' });
  assert.deepEqual(await visit(local, 610, { stage: 'Won' }), { stage: 'Changed from Proposal' });
  assert.deepEqual(await visit(local, 1200, { stage: 'Won' }), {});
});

test('fields that load slowly are never reported as changed', async () => {
  const local = {};
  await visit(local, 0);
  const seen = [];
  await visit(local, 600, { region: '' }, {
    stay: 0,
    during: async (page) => {
      for (let i = 0; i < 60; i++) {
        if (i === 40) page.$('[name="region"]').textContent = 'Oslo'; // after 20 s
        await page.tick(500);
        seen.push(...Object.keys(marks(page)));
      }
    }
  });
  assert.deepEqual(seen, []);
});

test('the same pills in another order are not a change', async () => {
  const local = {};
  await visit(local, 0);
  assert.deepEqual(await visit(local, 600, { communities: pills('Energy', 'Cloud') }), {});
});

test('the user’s own edits count', async () => {
  const local = {};
  await visit(local, 0);
  const seen = await visit(local, 600, {}, {
    during: async (page) => {
      page.$('[name="stage"]').textContent = 'Lost';
      await page.tick(60_000);
    }
  });
  assert.deepEqual(seen, { stage: 'Changed from Proposal' });
});

test('a long stay is one visit, and coming back to a tab after a break is a new one', async () => {
  const local = {};
  await visit(local, 0);
  await visit(local, 600, { stage: 'Won' }, {
    during: async (page) => {
      await page.tick(3 * 60 * MINUTE);
      assert.deepEqual(marks(page), { stage: 'Changed from Proposal' });

      show(page, 'hidden');
      await page.tick(40 * MINUTE);
      page.$('[name="region"]').textContent = 'Bergen';
      show(page, 'visible');
      await page.tick(60_000);
      assert.deepEqual(marks(page), { region: 'Changed from Oslo' });
    }
  });
});

test('a change while the tab is in the background is marked on return', async () => {
  await visit({}, 0, {}, {
    during: async (page) => {
      show(page, 'hidden');
      await page.tick(10 * MINUTE);
      page.$('[name="region"]').textContent = 'Bergen';
      await page.tick(40 * MINUTE);
      show(page, 'visible');
      await page.tick(60_000);
      assert.deepEqual(marks(page), { region: 'Changed from Oslo' });
    }
  });
});

test('records and hosts are kept apart', async () => {
  const local = {};
  await visit(local, 0);
  assert.deepEqual(await visit(local, 600, { stage: 'Won' }, { url: recordUrl(RECORD_B) }), {});
  assert.deepEqual(await visit(local, 600, { stage: 'Won' }, { url: recordUrl(RECORD_A, 'test.service-now.com') }), {});
  assert.equal(history(local).length, 3);
});

test('moving to another record in the same tab does not mix their values', async () => {
  const local = {};
  await visit(local, 0);
  await visit(local, 0, { stage: 'Lead' }, { url: recordUrl(RECORD_B) });
  await visit(local, 600, {}, {
    during: async (page) => {
      page.goTo(recordUrl(RECORD_B));
      page.$('#record').remove();
      page.document.body.insertAdjacentHTML('beforeend', recordHtml({ ...BASE, stage: 'Won' }));
      await page.tick(60_000);
      assert.deepEqual(marks(page), { stage: 'Changed from Lead' });
    }
  });
  assert.deepEqual(await visit(local, 1200), {});
});

test('the old form lingering after moving on is not stored for the new record', async () => {
  const local = {};
  await visit(local, 0, { stage: 'Lead' }, { url: recordUrl(RECORD_B) });
  await visit(local, 600, {}, {
    during: async (page) => {
      page.goTo(recordUrl(RECORD_B));
      await page.tick(15_000);
      assert.deepEqual(marks(page), {});
      page.$('#record').remove();
      page.document.body.insertAdjacentHTML('beforeend', recordHtml({ ...BASE, stage: 'Lead' }));
      await page.tick(60_000);
      assert.deepEqual(marks(page), {});
    }
  });
  assert.deepEqual(await visit(local, 1200, { stage: 'Lead' }, { url: recordUrl(RECORD_B) }), {});
});

test('two records that show the same values are still told apart', async () => {
  // A small layout, and two deals with the same customer at the same stage.
  const settings = { fieldLayout: layout('account', 'stage'), collapsedFields: [] };
  const moveFromAToB = async (name, wait) => {
    const local = {};
    await visit(local, 0, { stage: 'Lead' }, { settings, url: recordUrl(RECORD_B) });
    return visit(local, 600, { stage: 'Won' }, {
      settings,
      during: async (page) => {
        page.goTo(recordUrl(RECORD_B));
        page.$('#record').remove();
        page.document.body.insertAdjacentHTML('beforeend', recordHtml({ opportunity_name: name, stage: 'Won' }));
        await page.tick(wait);
      }
    });
  };
  assert.deepEqual(await moveFromAToB('Rail bid', 10_000), { stage: 'Changed from Lead' });
  // With the same name as well, it takes longer to be sure the old form is gone.
  assert.deepEqual(await moveFromAToB('Harbour bid', 10_000), {});
  assert.deepEqual(await moveFromAToB('Harbour bid', 45_000), { stage: 'Changed from Lead' });
});

test('a field that is not on the form, or in a closed section, is not a change', async () => {
  const local = {};
  await visit(local, 0);
  const closed = '<div aria-hidden="true"><now-record-string name="region"></now-record-string></div>';
  assert.deepEqual(await visit(local, 600, { region: closed, communities: '<i></i>' }), {});
  assert.deepEqual(await visit(local, 1200, { region: 'Bergen' }), { region: 'Changed from Oslo' });
});

test('turned off, nothing is stored or marked', async () => {
  const local = {};
  await visit(local, 0);
  const before = JSON.stringify(local[history(local)[0]]);
  const settings = { trackChanges: false };
  assert.deepEqual(await visit(local, 600, { stage: 'Won' }, { settings }), {});
  assert.equal(JSON.stringify(local[history(local)[0]]), before);
  await visit(local, 600, {}, { settings, url: recordUrl(RECORD_B) });
  assert.equal(history(local).length, 1);
});

test('old records go after 90 days, and the oldest when there are more than 200', async () => {
  const local = {};
  const entry = (at) => ({ at, now: { stage: 'Lead' }, base: null, baseAt: 0 });
  local[`${PREFIX}h/expired`] = entry(T0 - 91 * DAY);
  for (let i = 0; i < 210; i++) local[`${PREFIX}h/${i}`] = entry(T0 - DAY - i * MINUTE);
  local['sncrm.discovery.v1'] = [];
  await visit(local, 0);
  const left = history(local);
  assert.equal(left.length, 200);
  assert.ok(left.includes(`${PREFIX}h/0`) && left.some((k) => k.endsWith(RECORD_A)));
  assert.ok(!left.includes(`${PREFIX}h/expired`) && !left.includes(`${PREFIX}h/209`));
  assert.ok('sncrm.discovery.v1' in local, 'other data must be left alone');
});

test('Clear history deletes the history and nothing else', async () => {
  const local = { 'sncrm.discovery.v1': [], [`${PREFIX}h/a`]: { at: 1, now: {} }, [`${PREFIX}h/b`]: { at: 1, now: {} } };
  const page = openOptions({ local });
  await page.tick(50);
  page.byId('clearHistory').click();
  await page.tick(50);
  assert.deepEqual(history(local), []);
  assert.ok('sncrm.discovery.v1' in local);
  assert.match(page.byId('historyStatus').textContent, /cleared/i);
  page.close();
});

test('clearing the history while a record is open removes its marks', async () => {
  const local = {};
  await visit(local, 0);
  await visit(local, 600, { stage: 'Won' }, {
    during: async (page) => {
      assert.deepEqual(marks(page), { stage: 'Changed from Proposal' });
      await page.chrome.storage.local.remove(history(local));
      await page.tick(60_000);
      assert.deepEqual(marks(page), {});
    }
  });
});

test('damaged history is ignored', async () => {
  for (const broken of [null, 7, 'x', {}, { at: 'x', now: 5, base: [] }]) {
    const local = { [`${PREFIX}thehub.soprasteria.com/${RECORD_A}`]: broken };
    assert.deepEqual(await visit(local, 0, {}, { stay: 10_000 }), {});
  }
});

test('after the extension is removed, the panel still follows to the next record', async () => {
  await visit({}, 0, {}, {
    during: async (page) => {
      delete page.chrome.storage;
      page.goTo(recordUrl(RECORD_B));
      page.$('#record').remove();
      page.document.body.insertAdjacentHTML('beforeend', recordHtml({ ...BASE, stage: 'Won' }));
      await page.tick(10_000);
      assert.equal(page.state(), 'mounted');
      assert.match(page.$('[data-sncrm-field="stage"]').textContent, /Won/);
    }
  });
});
