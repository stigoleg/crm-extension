'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { layout, openRecord, recordHtml } = require('./helpers/page');

const page = openRecord();
const { markdown, dates, extractors } = page.window.SNCRM;
test.after(() => page.close());

async function cardText(key, value) {
  const p = openRecord({ body: recordHtml({ [key]: value }), settings: { fieldLayout: layout(key, 'account') } });
  await p.tick(1500);
  const text = p.$('.sncrm-card-value').textContent;
  p.close();
  return text;
}

for (const [input, expected] of [
  ['1500', '1 500'],
  ['1,5', '1,5'],
  ['12,50', '12,50'],
  ['1234567,89', '1 234 567,89'],
  ['1 000 000,00', '1 000 000,00'],
  ['1.000.000,50', '1 000 000,50'],
  ['1,000,000.50', '1 000 000.50'],
  ['1.000.000', '1 000 000'],
  ['1,000,000', '1 000 000'],
  ['-2500000', '-2 500 000'],
  // One separator before exactly three digits can mean thousands or decimals.
  ['1,500', '1,500'],
  ['1.500', '1.500'],
  ['12,34,5', '12,34,5'],
  ['NOK 1 000 000,00', 'NOK 1 000 000,00'],
  ['N/A', 'N/A']
]) {
  test(`number "${input}" shows as "${expected}"`, async () => {
    assert.equal(await cardText('assignment_amount', input), expected);
  });
}

function links(source) {
  const host = page.document.createElement('div');
  host.innerHTML = markdown.render(source);
  return {
    text: host.textContent.trim(),
    hrefs: Array.from(host.querySelectorAll('a'), (a) => a.getAttribute('href')),
    targets: Array.from(host.querySelectorAll('a'), (a) => a.getAttribute('target')),
    host
  };
}

test('query strings survive in links', () => {
  const url = 'https://x.no/nav_to.do?a=1&b=2';
  assert.deepEqual(links(`[a](${url})`).hrefs, [url]);
  assert.deepEqual(links(url).hrefs, [url]);
});

test('several links on one line stay intact when URLs contain underscores', () => {
  const out = links('[a](https://x.no/one) and [b](https://x.no/x_ssasi_crm/two_b) and https://x.no/_c_/d');
  assert.deepEqual(out.hrefs, ['https://x.no/one', 'https://x.no/x_ssasi_crm/two_b', 'https://x.no/_c_/d']);
  assert.deepEqual(out.targets, ['_blank', '_blank', '_blank']);
});

test('a link does not eat underscores later in the line', () => {
  assert.equal(links('[a](https://x.no/one) uses due_date here').text, 'a uses due_date here');
});

test('formatting inside and around link text still works', () => {
  const { host } = links('**See [the *final* `bid`](https://x.no/a) now**');
  assert.equal(host.querySelector('strong a em').textContent, 'final');
  assert.equal(host.querySelector('a code').textContent, 'bid');
});

test('sentence punctuation and brackets are not part of a bare link', () => {
  assert.deepEqual(links('See https://x.no/one.').hrefs, ['https://x.no/one']);
  assert.deepEqual(links('(https://x.no/one)').hrefs, ['https://x.no/one']);
  assert.deepEqual(links('<https://x.no/one>').hrefs, ['https://x.no/one']);
  assert.deepEqual(links('https://x.no/wiki/A_(b)').hrefs, ['https://x.no/wiki/A_(b)']);
  assert.equal(links('See https://x.no/one.').text, 'See https://x.no/one.');
});

test('a URL used as link text does not nest links', () => {
  assert.deepEqual(links('[see https://x.no/a here](https://x.no/b)').hrefs, ['https://x.no/b']);
});

test('root-relative links cannot reach another host', () => {
  for (const target of ['/\\evil.example/x', '//evil.example/x']) {
    assert.deepEqual(links(`[a](${target})`).hrefs, ['#']);
  }
});

test('markup in the source never becomes elements', () => {
  const { host } = links('<img src=x onerror=alert(1)> [x](https://a.no/"onmouseover=alert(1)) `<b>`');
  assert.equal(host.querySelector('img, b'), null);
  for (const a of host.querySelectorAll('a')) assert.equal(a.hasAttribute('onmouseover'), false);
});

test('impossible dates are rejected instead of rolling over', () => {
  for (const value of ['31.02.2026', '04/30/2026', '2026-13-01', '2026-02-30', '10.10.2026 25:00']) {
    assert.equal(dates.parseSnDate(value), null, value);
  }
  assert.equal(dates.parseSnDate('29.02.2028').getMonth(), 1);
  assert.equal(dates.parseSnDate('2026-04-30 14:05:00').getHours(), 14);
});

test('only deadline fields show a countdown', async () => {
  const p = openRecord({
    body: recordHtml({ due_date: '01.02.2020', assignment_start_date: '01.02.2020' }),
    settings: { fieldLayout: layout('due_date', 'assignment_start_date') }
  });
  await p.tick(1500);
  const [due, start] = p.$$('.sncrm-card');
  assert.match(due.textContent, /overdue/);
  assert.doesNotMatch(start.textContent, /overdue/);
  assert.match(start.textContent, /01\.02\.2020/);
  p.close();
});

test('a new field is named by its aria-label', () => {
  const host = page.document.createElement('div');
  host.innerHTML = '<div name="bid_class" aria-label="Bid class">A</div>';
  page.document.body.append(host);
  const found = extractors.discoverFields(host).discoveries.find((d) => d.serviceNowName === 'bid_class');
  assert.equal(found.label, 'Bid class');
  host.remove();
});

test('a text area is read as it is now, with its line breaks', async () => {
  const page = openRecord({
    body: recordHtml({ description: '<textarea name="description">First line\n\n- point</textarea>' }),
    settings: { fieldLayout: layout('account', 'description') }
  });
  await page.tick(1500);
  const body = () => page.$('[data-sncrm-field="description"] .sncrm-md-body');
  assert.equal(body().querySelector('li').textContent, 'point');
  page.$('textarea').value = 'Edited';
  await page.tick(5000);
  assert.equal(body().textContent.trim(), 'Edited');
  page.close();
});
