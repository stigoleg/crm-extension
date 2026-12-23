'use strict';

/* Several tests load one source file at a time around stubbed neighbours.
 * These are the real shared modules each file cannot run without. */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const NEEDS = {
  'src/content/controller.js': [
    'src/shared/schedule.js',
    'src/shared/extension-context.js',
    'src/shared/field-layout.js',
    'src/shared/presets.js',
    'src/shared/visit-history.js'
  ],
  'src/content/extractors.js': ['src/shared/dom.js'],
  'src/content/ui.js': ['src/content/top-bar.js'],
  'src/content/original-description-enhancer.js': ['src/shared/dom.js'],
  'src/options/options.js': [
    'src/shared/constants.js',
    'src/shared/log.js',
    'src/shared/extension-context.js',
    'src/shared/field-layout.js',
    'src/shared/presets.js',
    'src/shared/visit-history.js'
  ],
  'src/shared/discovery-storage.js': ['src/shared/extension-context.js'],
  'src/shared/storage.js': ['src/shared/extension-context.js', 'src/shared/field-layout.js']
};

function withNeeds(relPath) {
  return [...(NEEDS[relPath] || []), relPath];
}

function sourceOf(relPath) {
  return withNeeds(relPath).map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
}

module.exports = { sourceOf, withNeeds };
