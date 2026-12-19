# Program file format

The app knows nothing about your training until it reads a program file:
one JSON document that lists your sessions, exercises, sets, rep ranges and
the week-by-week plan. Keep it in your own (private) repo, or import it
from Files on the phone.

Start from [`examples/program.sample.json`](../examples/program.sample.json):
copy it, change the start date, and edit the sessions. The app checks the
file when it loads it and lists any problems.

## Top level

```json
{
  "schema": 1,
  "units": "lb",
  "plan": { ... },
  "muscle_groups": ["chest", "back", ...],
  "versions": { "A": { "sessions": [ ... ] }, "B": { ... } }
}
```

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | Always `1` for this version of the format. |
| `units` | no | Weight unit shown and logged: `"lb"` (default) or `"kg"`. |
| `plan` | yes | Dates, weeks and recovery rule (below). |
| `versions` | yes | One entry per routine version, keyed by its name (`"A"`, `"B"`, …). A plan with one routine has one version. |
| `muscle_groups` | no | Order of muscle groups in reports. |

## `plan`

```json
"plan": {
  "name": "Sample 8-week dumbbell plan",
  "start": "2027-01-04",
  "weeks": 8,
  "versions": { "A": [1, 2, 3, 4], "B": [5, 6, 7, 8] },
  "recovery_weeks": [4, 8],
  "recovery": { "set_factor": 0.5, "rounding": "up", "skip_finisher": true },
  "recovery_rule": "same weights, half the sets, no finisher."
}
```

| Field | Required | Meaning |
|---|---|---|
| `start` | yes | The Monday of week 1 (`YYYY-MM-DD`). The app works out today's week from it. |
| `weeks` | yes | How many weeks the plan runs. Before the start the app shows week 1; after the end, the last week. |
| `versions` | yes | Which weeks use which version. Every week from 1 to `weeks` must belong to exactly one version. |
| `recovery_weeks` | no | Weeks with reduced volume. |
| `recovery` | no | How recovery weeks cut sets: sets × `set_factor`, rounded `up`, `down` or `nearest` (never below 1), and whether the finisher is dropped. Default: `0.5`, `up`, `true` (3 sets → 2, 2 → 1). |
| `recovery_rule` | no | A sentence shown on the home screen in a recovery week. |
| `name` | no | Shown nowhere yet; for you. |

The person using the app can always override the week and the version by
hand on the home screen.

## Sessions

```json
{ "id": "upper", "name": "Upper body", "day": "Mon", "details": "~30 min",
  "exercises": [ ... ] }
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Lowercase letters, digits and dashes. Unique within a version. Used in log file names (`2027-01-04-upper.json`). Give the same kind of session the same id in every version. |
| `name` | yes | Shown on the home screen. |
| `day`, `details` | no | Shown under the name ("Mon · 13 sets · ~30 min"). The home screen lists sessions in weekday order when `day` starts with a weekday (`Mon`, `Tuesday`, …); others follow in file order. |
| `notes` | no | List of extra notes, for your own printouts. |

## Exercises

```json
{ "id": "one-arm-row", "pair": "1b", "name": "One-arm row",
  "sets": 3, "min": 8, "max": 10, "type": "weighted", "per_side": "arm",
  "muscle": "back", "rest": 90,
  "description": "One hand and knee on a bench, back flat. ..." }
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Lowercase letters, digits and dashes. **The app finds "last time" and the default weight by this id**, across sessions and versions, so use the same id for the same move everywhere. |
| `pair` | yes | Order and pairing: `1`, `2`, … for a move done on its own; `1a`, `1b` (and `1c`…) for moves done alternately. The app steps through 1a set 1, 1b set 1, 1a set 2, … and rests after each round. |
| `name` | yes | Shown while logging. |
| `sets` | yes | Sets in a normal week. |
| `min`, `max` | yes, except finishers | Rep range (or seconds for timed moves). Use the same number twice for a fixed target. A move counts as ready for more weight when every set reaches `max`. |
| `type` | yes | `weighted`: weight and reps. `bodyweight`: reps only. `timed`: seconds (with a built-in timer). |
| `weighted` | no | For `timed` moves: `true` if a weight is held too (a loaded carry). |
| `per_side` | no | `arm`, `leg` or `side`: done one side at a time. The app logs the right and left sides separately (right first). |
| `finisher` | no | `true` for a last set to near failure. Needs `target` (e.g. `"near failure"`) instead of `min`/`max`; reps are logged. Dropped in recovery weeks unless `recovery.skip_finisher` is `false`. |
| `muscle` | no | Main muscle group, for reports. |
| `rest` | no | Rest after this move's rounds, in seconds. Otherwise the app's setting (default 90 s). |
| `description` | no | How to do it; one tap away while logging. |
| `desc_title` | no | A different heading for the description. |

## Optional fields for printed trackers

`versions.<V>.title`, `intro` and `how_to` (a list of bullet points) are
ignored by the app. They are there for scripts that print the program as
a paper tracker.

## Session logs

Each finished session is saved as one JSON file, named
`<log folder>/<date>-<session id>.json` (a second session with the same id
on the same day gets `-2`). It repeats the exercise details it used, so a
log still makes sense after the program changes:

```json
{
  "schema": 2, "app": "strength-tracker", "id": "2027-01-04-upper-…",
  "date": "2027-01-04", "session": "upper", "session_name": "Upper body",
  "version": "A", "week": 1, "recovery": false, "units": "lb",
  "started": "…", "finished": "…", "finished_early": false,
  "exercises": [
    { "id": "floor-press", "pair": "1a", "name": "Floor press", "type": "weighted",
      "muscle": "chest", "planned_sets": 3, "min": 8, "max": 10,
      "sets": [
        { "set": 1, "status": "done", "segments": [{ "weight": 40, "reps": 10 }], "time": "…" },
        { "set": 2, "status": "done", "segments": [{ "weight": 40, "reps": 7 }, { "weight": 30, "reps": 3 }] },
        { "set": 3, "status": "skipped", "segments": [] }
      ] },
    { "id": "one-arm-row", "pair": "1b", "name": "One-arm row", "type": "weighted",
      "per_side": "arm", "planned_sets": 3, "min": 8, "max": 10,
      "sets": [
        { "set": 1, "status": "done", "segments": [
          { "side": "right", "weight": 40, "reps": 10 },
          { "side": "left", "weight": 40, "reps": 9 }] }
      ] }
  ],
  "notes": "Felt strong; go heavier on the press next time."
}
```

`status` is `done` or `skipped`. A set has more than one segment when it
was finished at a lighter weight (a drop). Timed moves log `seconds`
instead of `reps`. For a `per_side` move every segment carries `side`
(`right` or `left`), so each side has its own weight, reps or seconds,
and its own drops.

Notes are optional and free text. `notes` on the session is what you wrote
on the finish screen ("How did it go?"); `note` on an exercise is a note
added from that move's set screen. Either is left out when empty. The app
shows the notes from the last session with the same id (in any version)
when you start that session again, and each move's last note beside its
"Last:" line.

Schema 1 logs (before sides were recorded separately) stored one value
per set meaning "each side"; the app and reports read such a set as the
same on both sides.

Without GitHub, Settings → Back up exports the same records as one JSON
file (`{"sessions": [...]}`) or as CSV with one row per set segment
(with a `side` column for per-side moves).
