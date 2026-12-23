/* Shared constants. Attached to globalThis.SNCRM for cross-script access.
 * Loaded first in the content script list. Also imported via importScripts() in the
 * service worker and via <script> tags in popup/options. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});

  NS.constants = Object.freeze({
    /* The manifest decides which hosts the extension may run on. Every host
     * serves opportunities on the same UX Framework route, so the runtime only
     * checks this path. */
    SUPPORTED_PATH_PREFIX: '/x/ssasi/crm/record/x_ssasi_crm_opportunity/',
    SUPPORTED_SCHEMES: ['https:'],
    PANEL_ID: 'sncrm-overview-panel',
    STORAGE_KEY: 'sncrm.settings.v1',
    PRESET_KEY_PREFIX: 'sncrm.preset.v1.',
    DISCOVERY_STORAGE_KEY: 'sncrm.discovery.v1',
    SETTINGS_VERSION: 1,
    MOUNT_DEBOUNCE_MS: 150,
    REFRESH_DEBOUNCE_MS: 400,
    HYDRATION_TIMEOUT_MS: 30000,
    HYDRATION_POLL_MS: 500,
    HYDRATION_BACKOFF_MS: 5000,
    NAV_POLL_MS: 500,
    MSG: {
      GET_STATUS: 'sncrm/get-status',
      REFRESH: 'sncrm/refresh',
      TOGGLE_PANEL: 'sncrm/toggle-panel',
      OPEN_OPTIONS: 'sncrm/open-options'
    }
  });
})(typeof self !== 'undefined' ? self : globalThis);
