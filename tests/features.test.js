'use strict';

/* Reading and sharing: copy the overview, key facts, the shortcut and jumping
 * from a card to the field on the form. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openOptions, openRecord, recordHtml, recordUrl, RECORD_A } = require('./helpers/page');

const TOGGLE = { type: 'sncrm/toggle-panel' };

/* Captures what the extension puts on the clipboard. */
function withClipboard(window) {
  const written = [];
  window.Blob = class { constructor(parts, opts) { this.text = parts.join(''); this.type = opts.type; } };
  window.ClipboardItem = class { constructor(items) { this.items = items; } };
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: {
      async writeText(text) { written.push({ text }); },
      async write([item]) {
        written.push({ text: item.items['text/plain'].text, html: item.items['text/html'].text });
      }
    }
  });
  window.__written = written;
}

const button = (page, name) => page.$$('.sncrm-header button').find((b) => b.textContent === name);
const card = (page, key) => page.$(`[data-sncrm-field="${key}"]`);
const collapsed = (page) => page.panel().classList.contains('is-collapsed');
const facts = (page) => page.$$('.sncrm-fact').map((f) => Array.from(f.children, (c) => c.textContent).join(' '));

async function open(opts) {
  const page = openRecord(opts);
  await page.tick(1500);
  return page;
}

/* ----- Copy the overview ----- */

const COPY_FIELDS = {
  tcv: '1500000,50',
  communities: '<div name="communities"><button class="now-pill-button">Energy, Utilities</button><button class="now-pill-button">Public</button></div>',
  description: 'Scope with **bold** & <tags>',
  next_step: ''
};
const COPY_LAYOUT = layout('account', 'description', 'tcv', 'communities', 'next_step', 'stage');

test('Copy puts the filled-in fields on the clipboard in layout order, with a clean link', async () => {
  const page = await open({
    url: `${recordUrl()}/params/selected-tab-index/2?utm=x#top`,
    body: recordHtml({ ...COPY_FIELDS, description: '<textarea name="description"></textarea>' }),
    settings: { fieldLayout: COPY_LAYOUT },
    before: withClipboard
  });
  page.$('textarea').value = 'Scope with **bold**\n\n- one';
  button(page, 'Copy').click();
  await page.tick(50);
  assert.deepEqual(page.window.__written, [{
    text: [
      '- **Account:** Acme',
      '',
      '### Description',
      '',
      'Scope with **bold**',
      '',
      '- one',
      '',
      '- **TCV:** 1 500 000,50',
      '- **Communities:** Energy, Utilities; Public',
      '- **Stage:** Proposal',
      '',
      `[Open in ServiceNow](${recordUrl()})`
    ].join('\n')
  }]);
  assert.match(page.$('.sncrm-status').textContent, /copied/i);
  page.close();
});

test('Copy as rich text escapes values and renders only long text as Markdown', async () => {
  const page = await open({
    body: recordHtml({
      account: '<now-record-string name="account">A &lt;b&gt; snake_case_name *x*</now-record-string>',
      description: '<textarea name="description"></textarea>'
    }),
    settings: { fieldLayout: layout('account', 'description'), descriptionCopyFormat: 'rich' },
    before: withClipboard
  });
  page.$('textarea').value = '**bold**';
  button(page, 'Copy').click();
  await page.tick(50);
  const [{ html, text }] = page.window.__written;
  assert.match(html, /<li><strong>Account:<\/strong> A &lt;b&gt; snake_case_name \*x\*<\/li>/);
  assert.match(html, /<h3>Description<\/h3>.*<strong>bold<\/strong>/s);
  assert.ok(html.includes(`<a href="${recordUrl()}">Open in ServiceNow</a>`));
  assert.match(text, /\*\*bold\*\*/);
  page.close();
});

test('Copy uses the value on the form right now, not the last one drawn', async () => {
  const page = await open({ settings: { fieldLayout: layout('stage') }, before: withClipboard });
  page.$('[name="stage"]').textContent = 'Won';
  button(page, 'Copy').click();
  await page.tick(10);
  assert.match(page.window.__written[0].text, /Won/);
  page.close();
});

test('a refused clipboard is reported instead of claiming success', async () => {
  const page = await open({
    settings: { fieldLayout: layout('stage') },
    before: (window) => {
      withClipboard(window);
      window.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
      window.document.execCommand = () => false;
    }
  });
  button(page, 'Copy').click();
  await page.tick(50);
  assert.match(page.$('.sncrm-status').textContent, /couldn.t copy/i);
  page.close();
});

/* ----- Key facts ----- */

test('the collapsed panel shows key facts, including fields outside the layout', async () => {
  const page = await open({
    body: recordHtml({ apps_status: 'Active', due_date: '05.01.2020' }),
    settings: { fieldLayout: layout('account'), defaultCollapsed: true }
  });
  const [stage, status, due] = facts(page);
  assert.equal(stage, 'Stage Proposal');
  assert.equal(status, 'APPS Status Active');
  assert.match(due, /^Due Date 05\.01\.2020 overdue \d+ days$/);
  assert.equal(page.$$('.sncrm-card').length, 1, 'key facts must not add cards');
  page.close();
});

test('the hour of a deadline shows once it is today or tomorrow', async () => {
  const pad = (n) => String(n).padStart(2, '0');
  const inDays = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  };
  for (const [days, time, shown] of [
    [0, ' 12:00:00', 'today 12:00'],
    [1, ' 09:30:00', 'tomorrow 09:30'],
    [1, ' 00:00:00', 'tomorrow'],
    [0, '', 'today'],
    [5, ' 12:00:00', 'in 5 days']
  ]) {
    const page = await open({
      body: recordHtml({ due_date: inDays(days) + time }),
      settings: { fieldLayout: layout('account'), collapsedFields: ['due_date'] }
    });
    assert.deepEqual(facts(page), [`Due Date ${inDays(days)} ${shown}`]);
    page.close();
  }
});

test('key facts skip blank fields, follow changes and can be turned off', async () => {
  const page = await open({
    body: recordHtml({ apps_status: '' }),
    settings: { fieldLayout: layout('account'), collapsedFields: ['stage', 'apps_status'] }
  });
  assert.deepEqual(facts(page), ['Stage Proposal']);
  page.$('[name="stage"]').textContent = 'Won';
  await page.tick(5000);
  assert.deepEqual(facts(page), ['Stage Won']);
  await page.saveSettings({ collapsedFields: [] });
  await page.tick(50);
  assert.deepEqual(facts(page), []);
  page.close();
});

test('the settings page edits key facts, at most four and never the same twice', async () => {
  const page = openOptions();
  await page.tick(50);
  const pickers = Array.from(page.document.querySelectorAll('#keyFacts select'));
  assert.deepEqual(pickers.map((s) => s.value), ['stage', 'apps_status', 'due_date', '']);
  const names = Array.from(pickers[0].options, (o) => o.value);
  assert.ok(names.includes('account') && !names.includes('description'), 'long text does not fit');

  const pick = (i, value) => {
    pickers[i].value = value;
    pickers[i].dispatchEvent(new page.window.Event('change', { bubbles: true }));
  };
  pick(3, 'account');
  pick(1, '');
  await page.tick(1000);
  assert.deepEqual(page.setting('collapsedFields'), ['stage', 'due_date', 'account']);
  pick(0, 'account');
  await page.tick(1000);
  assert.deepEqual(page.setting('collapsedFields'), ['account', 'due_date']);
  page.close();
});

/* ----- Shortcut ----- */

test('the shortcut opens and closes the panel', async () => {
  const page = await open({ settings: { defaultCollapsed: true } });
  const toggle = page.$('.sncrm-btn-toggle');
  await page.deliver(TOGGLE);
  assert.equal(collapsed(page), false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(toggle.textContent, 'Collapse');
  await page.deliver(TOGGLE);
  assert.equal(collapsed(page), true);
  assert.equal(toggle.textContent, 'Expand');
  page.close();
});

test('closing the panel does not lose keyboard focus', async () => {
  const page = await open({ settings: { fieldLayout: layout('account') } });
  card(page, 'account').querySelector('button').focus();
  await page.deliver(TOGGLE);
  assert.equal(page.document.activeElement, page.$('.sncrm-btn-toggle'));
  page.close();
});

/* ----- Jump to field ----- */

const FORM = recordHtml({
  stage: '<now-record-choice name="stage"><span>Proposal</span><input id="stage-input" value="Proposal"></now-record-choice>',
  bid_room: '<div name="bid_room"><a href="https://example.com/room">https://example.com/room</a></div>',
  description: '<textarea name="description">Scope of work</textarea>',
  region: ''
});
const FORM_LAYOUT = layout('account', 'stage', 'bid_room', 'description', 'region');

test('clicking a card closes the panel and focuses the field on the form', async () => {
  const page = await open({ body: FORM, settings: { fieldLayout: FORM_LAYOUT } });
  card(page, 'stage').querySelector('.sncrm-card-value').click();
  await page.tick(50);
  assert.equal(collapsed(page), true);
  assert.equal(page.document.activeElement.id, 'stage-input');
  assert.equal(page.window.__scrolledTo, page.$('[name="stage"]'));
  page.close();
});

test('an empty field can be jumped to, so it can be filled in', async () => {
  const page = await open({ body: FORM, settings: { fieldLayout: FORM_LAYOUT } });
  card(page, 'region').click();
  await page.tick(50);
  assert.equal(page.window.__scrolledTo, page.$('[name="region"]'));
  page.close();
});

test('links and selected text on a card keep working', async () => {
  const page = await open({ body: FORM, settings: { fieldLayout: FORM_LAYOUT } });
  page.window.open = () => {};
  card(page, 'bid_room').querySelector('a').click();
  await page.tick(50);
  assert.equal(collapsed(page), false, 'a link must not jump');

  const value = card(page, 'account').querySelector('.sncrm-card-value');
  page.window.getSelection().selectAllChildren(value);
  value.click();
  await page.tick(50);
  assert.equal(collapsed(page), false, 'selecting text must not jump');
  page.close();
});

test('long text jumps from its label only', async () => {
  const page = await open({ body: FORM, settings: { fieldLayout: FORM_LAYOUT } });
  const block = card(page, 'description');
  block.querySelector('.sncrm-md-body').click();
  await page.tick(50);
  assert.equal(collapsed(page), false);
  block.querySelector('.sncrm-jump').click();
  await page.tick(50);
  assert.equal(collapsed(page), true);
  assert.equal(page.document.activeElement, page.$('textarea[name="description"]'));
  page.close();
});

test('a field in a closed section is opened first', async () => {
  const page = await open({
    body: recordHtml({
      extra: '<span class="sn-section-header collapsable" id="late" aria-expanded="true">Estimates</span>' +
        '<div id="late-body"><div name="tcv"><input id="tcv-input" value="500"></div></div>'
    }),
    settings: { fieldLayout: layout('account', 'tcv') }
  });
  const header = page.$('#late');
  const body = page.$('#late-body');
  header.addEventListener('click', () => {
    header.setAttribute('aria-expanded', 'true');
    page.window.setTimeout(() => { body.hidden = false; }, 120);
  });
  header.setAttribute('aria-expanded', 'false');
  body.hidden = true;
  card(page, 'tcv').click();
  await page.tick(1000);
  assert.equal(header.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.activeElement.id, 'tcv-input');
  assert.equal(collapsed(page), true);
  page.close();
});

test('a field that is not on the form leaves the panel open and says so', async () => {
  const page = await open({ settings: { fieldLayout: layout('account', 'region') } });
  card(page, 'region').click();
  await page.tick(3000);
  assert.equal(collapsed(page), false);
  assert.match(page.$('.sncrm-status').textContent, /Region.*isn.t on this form/);
  await page.tick(5000);
  assert.equal(page.$('.sncrm-status').textContent, '');
  page.close();
});

test('jumping stops when the user moves to another record meanwhile', async () => {
  const page = await open({ settings: { fieldLayout: layout('account', 'region') } });
  card(page, 'region').click();
  page.goTo(recordUrl('b'.repeat(32)));
  await page.tick(3000);
  assert.notEqual(page.panel().getAttribute('data-record-id'), RECORD_A);
  assert.equal(page.$('.sncrm-status').textContent, '');
  page.close();
});
