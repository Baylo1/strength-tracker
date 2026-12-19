# Strength tracker

A small phone web app for logging dumbbell strength sessions. It is served
by GitHub Pages and installed on an iPhone with Safari's **Add to Home
Screen**. This repo holds code only: each person's program and session
logs live in their own private repo, or only on their phone.

## How it works

- **Program**: one JSON file describing your sessions, exercises, sets and
  week-by-week plan. Format: [`docs/program-format.md`](docs/program-format.md);
  starter: [`examples/program.sample.json`](examples/program.sample.json).
- **Two ways to keep data**, chosen in Settings:
  - *With a GitHub repo*: owner, repo name, branch, program file path
    (default `strength/program.json`), log folder (default
    `strength/log/`) and a fine-grained token for that one repo with
    Contents read and write. Set once; all kept on the phone only.
    Each finished session is saved as `<log folder>/<date>-<session>.json`.
    "Test connection" checks the repo, the program file and the token.
  - *Phone only*: import the program file from Files. Sessions stay on
    the phone; Settings → Back up exports them as JSON or CSV through
    the share sheet (also available as a backup with GitHub).
- **Plan week** comes from the program's start date; recovery weeks follow
  the program's recovery rule. Week and version can be set by hand.
- **Logging**: sets run in pair order (1a set 1, 1b set 1, 1a set 2…).
  Weight defaults to the last weight used for that move; reps to the plan.
  "+ drop" adds a lighter segment to a set. Timed moves have a timer.
- **Notes**: "Add a note" on a set screen keeps a note on that move; the
  finish screen asks "How did it go?" before saving. Both can be dictated
  with the keyboard's mic. Next time you start that session, last time's
  notes show before the first set (and in the overview), and each move's
  last note sits under its "Last:" line.
- **Rest timer** starts after each pair round (or after every set, in
  Settings). It beeps and flashes when rest is over while the app is on
  screen; the screen is kept awake during a session where allowed. iOS
  does not let a home-screen web app run timers or alerts in the
  background or with the phone locked.
- **Offline**: every change is saved on the phone at once; finished
  sessions upload when online; a service worker caches the app.

## Files

- `index.html`, `css/`, `js/` — the app (no build step, no dependencies)
  - `js/plan.js` — plan weeks, set order, summaries (pure logic)
  - `js/github.js` — GitHub contents API, plus a mock with the same interface
  - `js/store.js` — phone storage, upload queue, sync
  - `js/app.js` — screens
- `sw.js` — offline cache. Bump `VERSION` when shipping changes.
- `manifest.webmanifest`, `icons/` — home-screen install
- `docs/program-format.md`, `examples/program.sample.json` — program format and starter
- `tests/` — `node --test tests/*.test.mjs`

## Running locally with the mock

The mock GitHub layer keeps files in the browser's local storage and needs
no token. It uses `mock-data/program.json` if present (ignored by git, so
personal data never lands in this repo), otherwise the sample program:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Open <http://127.0.0.1:8765/?mock>. To simulate being offline, run
`localStorage.setItem('st.mock.offline', '1')` in the console.
