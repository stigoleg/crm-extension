# ServiceNow CRM Opportunity Overview

Chrome extension (Manifest V3) that injects a compact, configurable Overview
panel on ServiceNow CRM opportunity record pages.

It runs on opportunity records on these hosts:

- `https://*.service-now.com`
- `https://thehub.soprasteria.com`

### Using another ServiceNow address

Chrome only lets the extension run on the hosts listed in `manifest.json`. To
add one, for example `https://crm.example.com`:

1. Add `"https://crm.example.com/*"` to `host_permissions`.
2. Add `"https://crm.example.com/x/ssasi/crm/record/x_ssasi_crm_opportunity/*"`
   to `content_scripts[0].matches`.
3. Add the host to the lists in `tests/manifest.test.js`.
4. Reload the extension in `chrome://extensions`.

## Install (developer mode)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** on.
3. Click **Load unpacked** and pick this repository root (the folder
   containing `manifest.json`).
4. The badge shows **ON** when the active tab is a supported opportunity URL.

## Usage

Open any opportunity. The Overview panel appears at the top of the page.

- **Expand / Collapse**, or `Alt+Shift+O` (`⌥⇧O` on a Mac). Change the shortcut
  at `chrome://extensions/shortcuts`.
- **Key facts:** while collapsed, the panel shows up to four values beside its
  buttons, such as Stage and Due Date. Choose them in the settings. Only as many
  show as fit before ServiceNow's search field, in the order you chose. **+2**
  means two more did not fit: point at it to read them, or click it to open the
  panel. The hour of a deadline shows when it is today or tomorrow.
- **Go to a field:** click a card to close the panel and focus that field on the
  form. Its section is opened if needed. For long text, click the label. With
  the keyboard, press Enter on the label.
- **Copy:** copies all filled-in fields in your order, with a link to the
  record. The settings decide between Markdown and rich text.
- **Layouts:** make up to ten named layouts in the settings, from the current one
  or from the APPS, DPS or Advisory fields. Switch between them in the panel, the
  popup or the settings.
- **Changed:** a card is marked when its value changed since your last visit, and
  shows the previous value. A visit ends when you have been away from the
  opportunity for 30 minutes. Your own edits count too. A field that became
  empty is marked after about 30 seconds, because until then it may still be
  loading.
- **Refresh:** reads the form again.
- **Configure:** opens the settings, where you choose and arrange the fields.
  The extension's popup has the most common switches.

## Default fields

Account, Opportunity Name, Stage, Due Date, Close Date, Bid Room, APPS Status,
APPS Client Developer, APPS Community, APPS Opportunity Manager, APPS
Opportunity Team, Description, Next Step.

The list is `DEFAULT_FIELDS` in `src/shared/storage.js`.

If your instance exposes slightly different labels, the extractor normalizes
whitespace and case, and supports a small alias list per field (see
`src/content/field-registry.js`). Add aliases there to teach it new variants.

## Adding a newly detected field

The options page reports columns that exist on the live form but not in the
static catalog. To integrate one:

1. Add an entry to `RAW_FIELDS` in `src/content/field-registry.js`. Use the
   ServiceNow column name as `key`, the live section heading as `group`, and
   set `renderAs` when the value is a date (`date`), URL (`link`), pill set
   (`badge` / `badge-list`), integer (`number`), or long text (`markdown`).
2. Run `npm run build:content` so `src/content/content-script.bundle.js`
   picks up the registry change (the manifest loads only the bundle).
3. Run `npm test`.

Persisted `detected:*` discoveries for a promoted column fold into normal
`known` entries automatically, and selected `detected:<name>` layout keys
migrate to the static key on the next boot. Discovery re-runs on manual
Refresh and when a ServiceNow section is expanded, so new fields can be
picked up without reloading the record.

## Architecture

```
src/
  shared/        URL rule, settings, field layout, Markdown, dates, clipboard,
                 overview export, named layouts, visit history
  background/    service worker: badge, settings link, late injection
  content/       controller state machine, navigation tracker,
                 field registry, DOM extractors, UI, styles
  popup/         status + quick toggles
  options/       authoritative settings editor
```

- The manifest limits the extension to the CRM hosts. The exact path rule is
  enforced in `src/shared/url.js` (`isSupportedUrl`) and reused everywhere page
  support is checked.
- The manifest loads one file, `src/content/content-script.bundle.js`.
  `npm run build:content` generates it by joining the files listed in
  `scripts/build-content-bundle.js`. Never edit it by hand.
- Content script state machine handles delayed hydration, in-app navigation,
  record-to-record transitions, and DOM re-renders.
- Field extraction runs five ordered strategies per field: `data-field`
  attribute, `aria-labelledby`, `<label for>`, definition list, and
  normalized label-text match.
- Settings persist in `chrome.storage.sync` with a versioned schema. The
  content script listens for storage changes and re-renders live.
- The settings always hold the layout in use. Named layouts
  (`src/shared/presets.js`) are stored copies, one sync item each, so the code
  that draws the panel does not know about them.

## Markdown fields

- Markdown links allow `http:`, `https:`, `mailto:`, and same-origin
  root-relative ServiceNow paths such as `/nav_to.do?...` or `/x/...`.
- Dangerous link targets such as `javascript:` and protocol-relative
  `//...` links are rewritten to `#`.

## Debugging

1. Open the extension popup and enable **Debug logging**. (Or toggle
   `debug: true` from the options page.)
2. Open DevTools on the opportunity tab. Logs are namespaced:
   - `[sncrm:ctrl]` controller state transitions and mount decisions
   - `[sncrm:nav]` URL changes and their source (navigate, poll, …)
   - `[sncrm:extract]` which strategy won for each field, or miss reasons
   - `[sncrm:ui]` mount target chosen
   - `[sncrm:storage]` read/write operations
   - `[sncrm:sw]` service worker lifecycle
3. Failure-mode to log mapping:
   - no panel + badge OFF → unsupported URL (check the host in
     `manifest.json` and the path)
   - no panel + badge ON → content script not injected (reload, check
     `chrome://extensions` errors)
   - empty panel with skeleton stuck → hydration timeout (inspect DOM; may
     need a new alias)
   - empty values for a field → `[sncrm:extract] miss <key>`; add an alias
     or DOM hint
   - panel duplicated → should be impossible (guarded by `PANEL_ID`);
     report as a bug
4. Storage issues are visible under `chrome://extensions` → Inspect views
   → Service worker → `[sncrm:storage]`.

## Testing

```bash
npm ci
npm run check:bundle   # the generated bundle matches the source
npm test               # jsdom tests, run in parallel by Node's test runner
npm run test:browser   # the real extension in Chromium, against a mock CRM
```

The browser tests need Playwright's Chromium (`npx playwright install
chromium`). Set `CHROMIUM_PATH` to use another Chromium build. Regular Chrome
does not load unpacked extensions from the command line.

GitHub Actions runs the first three on pull requests and on `main`.

The mock page cannot tell you whether ServiceNow itself has changed, so after a
larger change also check a real record:

1. Reload the extension in `chrome://extensions`.
2. Open an opportunity from a list. The panel appears without a page reload.
3. Go to a second opportunity. All values are replaced.
4. Change a setting. The panel follows at once.

## Permissions

- `storage`: save settings, and what you have seen (below).
- `scripting`: start the panel when an opportunity is opened from a list without
  a page load, and in tabs that are already open when the extension is
  installed or updated.
- Access to `https://*.service-now.com` and `https://thehub.soprasteria.com`.
  Chrome ignores paths in `host_permissions`, so this covers the whole host. The
  panel itself only runs on opportunity records.

After updating from 1.1.0, the details page in `chrome://extensions` still says
"Read your browsing history" and lists every https site. Chrome keeps showing what
was approved earlier. Version 1.2.0 no longer has that access, and a new
installation does not show it.

## Stored data

- **Settings and layouts** are in `chrome.storage.sync`, so Chrome syncs them
  between your computers.
- **Visit history** is in `chrome.storage.local` and stays on this computer. It
  holds the values of the fields you show, for the 200 opportunities you visited
  last and for at most 90 days. Texts over 120 characters and Markdown fields are
  stored only as a fingerprint that shows whether they changed. The values are
  not encrypted. The settings have a switch to turn this off and a button to
  clear the history.
- **Detected fields** (names and labels, no values) are also stored locally.

The extension cannot see your browsing history or the address of tabs on other
sites. It has no external libraries, no analytics and makes no network calls.
