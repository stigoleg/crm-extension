'use strict';

/* Uses Playwright's own Chromium. Set CHROMIUM_PATH to run against another
 * build, for example one that is already installed. */
function launchOptions(extra = {}) {
  const options = { headless: true, ...extra };
  if (process.env.CHROMIUM_PATH) options.executablePath = process.env.CHROMIUM_PATH;
  return options;
}

module.exports = { launchOptions };
