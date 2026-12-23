'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const RECORD_PATH = '/x/ssasi/crm/record/x_ssasi_crm_opportunity/*';

test('the extension asks for the CRM hosts only, and never for browsing history', () => {
  assert.deepEqual(manifest.permissions, ['storage', 'scripting']);
  assert.deepEqual(manifest.host_permissions, [
    'https://*.service-now.com/*',
    'https://thehub.soprasteria.com/*'
  ]);
});

test('content scripts run on opportunity pages of exactly those hosts', () => {
  assert.deepEqual(
    manifest.content_scripts.flatMap((entry) => entry.matches),
    manifest.host_permissions.map((host) => host.replace(/\/\*$/, RECORD_PATH))
  );
});

test('every file the manifest and the extension pages name exists', () => {
  const pages = [manifest.action.default_popup, manifest.options_ui.page];
  const files = [
    manifest.background.service_worker,
    ...pages,
    ...Object.values(manifest.icons || {}),
    ...manifest.content_scripts.flatMap((entry) => [...entry.js, ...entry.css]),
    ...pages.flatMap((page) => Array.from(
      read(page).matchAll(/<script src="([^"]+)">/g),
      (m) => path.join(path.dirname(page), m[1])
    ))
  ];
  assert.deepEqual(files.filter((file) => !fs.existsSync(path.join(ROOT, file))), []);
});

test('icons have the size they are declared with', () => {
  for (const [size, file] of Object.entries(manifest.icons)) {
    const png = fs.readFileSync(path.join(ROOT, file));
    assert.equal(png.readUInt32BE(16), Number(size), `${file} width`);
    assert.equal(png.readUInt32BE(20), Number(size), `${file} height`);
  }
});
