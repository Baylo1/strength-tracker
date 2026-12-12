# Strength tracker

A small phone web app for logging dumbbell strength sessions. It is served
by GitHub Pages and installed on an iPhone with Safari's **Add to Home
Screen**. It holds code only: the routines and the session logs live in a
separate private repo, read and written through the GitHub contents API.

## How it works

- **Routines** come from `strength/program.json` in the private repo
  (fetched with your token, then cached on the phone).
- **Plan week** is worked out from the date and the plan in that file
  (start date, which weeks use version A or B, which are recovery weeks).
  Recovery weeks halve the sets (3 → 2, 2 → 1) and drop the finisher.
  Week and version can be set by hand on the home screen.
- **Logging**: sets run in pair order (1a set 1, 1b set 1, 1a set 2…).
  Weight defaults to the last weight used for that move; reps to the plan.
  "+ drop" adds a lighter segment to a set. Timed moves have a timer.
- **Rest timer** starts after each pair round (or after every set, in
  Settings). It beeps and flashes when rest is over, while the app is on
  screen; the screen is kept awake during a session where the phone
  allows it. iOS does not let a home-screen web app run timers or alerts
  while it is in the background or the phone is locked.
- **Saving**: every change is stored on the phone at once, so a reload
  loses nothing. A finished session goes into an upload queue and is
  written to `strength/log/YYYY-MM-DD-<session-id>.json` in the private
  repo when online (a second session with the same name that day gets
  `-2`). Works offline: a service worker caches the app.
- **Token**: a fine-grained personal access token, limited to the
  private repo with Contents read and write. It is stored only in the
  phone's local storage, entered on the Settings screen.

## Files

- `index.html`, `css/`, `js/` — the app (no build step, no dependencies)
  - `js/plan.js` — plan weeks, set order, summaries (pure logic)
  - `js/github.js` — GitHub contents API, plus a mock with the same interface
  - `js/store.js` — phone storage, upload queue, sync
  - `js/app.js` — screens
- `sw.js` — offline cache. Bump `VERSION` when shipping changes.
- `manifest.webmanifest`, `icons/` — home-screen install
- `tests/` — `node --test tests/*.test.mjs`

## Running locally with the mock

The mock GitHub layer keeps files in the browser's local storage and needs
no token. Put a copy of your `program.json` in `mock-data/` (ignored by
git, so personal data never lands in this repo), then:

```bash
cp /path/to/training-repo/strength/program.json mock-data/
python3 -m http.server 8765 --bind 127.0.0.1
```

Open <http://127.0.0.1:8765/?mock>. To simulate being offline, run
`localStorage.setItem('st.mock.offline', '1')` in the console.
