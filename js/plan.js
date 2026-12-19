// Pure plan logic: weeks, versions, set order, log helpers. No DOM, no storage.

const DAY = 86400000;

export function isoToUTC(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function localISO(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Plan week for a date: 1 = the week starting plan.start (a Monday). Can be <1 or >weeks. */
export function rawWeek(plan, iso) {
  const days = Math.floor((isoToUTC(iso) - isoToUTC(plan.start)) / DAY);
  return Math.floor(days / 7) + 1;
}

export function clampWeek(plan, week) {
  return Math.min(Math.max(week, 1), plan.weeks);
}

export function versionForWeek(plan, week) {
  for (const [v, weeks] of Object.entries(plan.versions)) if (weeks.includes(week)) return v;
  return Object.keys(plan.versions)[0];
}

export function isRecovery(plan, week) {
  return plan.recovery_weeks.includes(week);
}

/** What the date says, plus any manual override ({week, version}). */
export function resolveWeek(plan, iso, override = {}) {
  const raw = rawWeek(plan, iso);
  const week = override.week ? clampWeek(plan, override.week) : clampWeek(plan, raw);
  const version = override.version || versionForWeek(plan, week);
  return {
    raw,
    week,
    version,
    recovery: isRecovery(plan, week),
    outside: raw < 1 || raw > plan.weeks,
    overridden: Boolean(override.week || override.version),
  };
}

export const DEFAULT_RECOVERY = { set_factor: 0.5, rounding: 'up', skip_finisher: true };

/** Sets planned for an exercise. In a recovery week the program's rule applies;
 *  by default sets are halved rounding up (3 → 2, 2 → 1) and the finisher is dropped. */
export function plannedSets(ex, recovery, rule = DEFAULT_RECOVERY) {
  if (!recovery) return ex.sets;
  const r = { ...DEFAULT_RECOVERY, ...rule };
  if (ex.finisher && r.skip_finisher) return 0;
  const raw = ex.sets * r.set_factor;
  const n = r.rounding === 'down' ? Math.floor(raw) : r.rounding === 'nearest' ? Math.round(raw) : Math.ceil(raw);
  return Math.max(1, n);
}

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Sessions in week order by their `day` (Mon → Sun); ones without a weekday keep file order, last. */
export function sortSessions(sessions) {
  const rank = (s) => {
    const i = WEEKDAYS.indexOf(String(s.day || '').trim().slice(0, 3).toLowerCase());
    return i === -1 ? WEEKDAYS.length : i;
  };
  return sessions.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([s]) => s);
}

export function pairGroup(pair) {
  return parseInt(pair, 10);
}

/** Step order: within a pair group, round-robin by set (1a s1, 1b s1, 1a s2, ...). */
export function buildSteps(exercises) {
  const groups = new Map();
  exercises.forEach((ex, e) => {
    const g = pairGroup(ex.pair);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  });
  const steps = [];
  for (const g of [...groups.keys()].sort((a, b) => a - b)) {
    const members = groups.get(g);
    const rounds = Math.max(...members.map((e) => exercises[e].sets.length));
    for (let s = 0; s < rounds; s++) {
      for (const e of members) if (s < exercises[e].sets.length) steps.push({ e, s });
    }
  }
  return steps;
}

/** A new in-progress session in log shape. */
export function newSession(program, sessionId, info, now = new Date()) {
  const def = program.versions[info.version].sessions.find((s) => s.id === sessionId);
  const exercises = def.exercises
    .map((ex) => {
      const n = plannedSets(ex, info.recovery, program.plan.recovery);
      const out = {
        id: ex.id,
        pair: ex.pair,
        name: ex.name,
        type: ex.type,
        muscle: ex.muscle,
        planned_sets: n,
        sets: Array.from({ length: n }, (_, i) => ({ set: i + 1, status: 'todo', segments: [] })),
      };
      if (ex.type === 'timed') out.weighted = Boolean(ex.weighted);
      if (ex.per_side) out.per_side = ex.per_side;
      if (ex.finisher) {
        out.finisher = true;
        out.target = ex.target;
      } else {
        out.min = ex.min;
        out.max = ex.max;
      }
      if (ex.rest) out.rest = ex.rest;
      return out;
    })
    .filter((ex) => ex.planned_sets > 0);
  return {
    schema: 2, // 2: per-side sets record right and left separately
    app: 'strength-tracker',
    id: `${localISO(now)}-${sessionId}-${now.getTime().toString(36)}`,
    date: localISO(now),
    session: sessionId,
    session_name: def.name,
    version: info.version,
    week: info.week,
    recovery: info.recovery,
    units: program.units || 'lb',
    started: now.toISOString(),
    finished: null,
    finished_early: false,
    exercises,
  };
}

export function sessionCounts(session) {
  let done = 0, skipped = 0, todo = 0;
  for (const ex of session.exercises)
    for (const s of ex.sets) {
      if (s.status === 'done') done++;
      else if (s.status === 'skipped') skipped++;
      else todo++;
    }
  return { done, skipped, todo, total: done + skipped + todo };
}

export function usesWeight(ex) {
  return ex.type === 'weighted' || (ex.type === 'timed' && ex.weighted);
}

/** "8", "8–10", "30–45 s", "near failure", with " each arm" when one side at a time. */
export function targetText(ex) {
  let t;
  if (ex.finisher) t = ex.target;
  else {
    t = ex.min === ex.max ? `${ex.min}` : `${ex.min}–${ex.max}`;
    t += ex.type === 'timed' ? ' s' : ' reps';
  }
  return ex.per_side ? `${t} each ${ex.per_side}` : t;
}

function segText(seg, ex) {
  const amount = ex.type === 'timed' ? `${seg.seconds} s` : `${seg.reps}`;
  return seg.weight != null && usesWeight(ex) ? `${fmtNum(seg.weight)} × ${amount}` : amount;
}

export function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

// ---------- sides: per-side moves log right and left as separate segments ----------
export const SIDES = ['right', 'left'];

/** Segments of a set for one side (all of them for a two-sided move). */
export function sideSegments(set, side) {
  return side ? set.segments.filter((g) => g.side === side) : set.segments;
}

/** Older logs (schema 1) stored one value for "each side": read it as the same on both sides. */
export function normaliseLog(log) {
  if (!log || !Array.isArray(log.exercises)) return log;
  for (const ex of log.exercises) {
    if (!ex.per_side) continue;
    for (const st of ex.sets) {
      if (st.segments.length && st.segments.every((g) => !g.side))
        st.segments = SIDES.flatMap((side) => st.segments.map((g) => ({ side, ...g })));
    }
  }
  return log;
}

function amountText(seg, ex) {
  return ex.type === 'timed' ? `${seg.seconds} s` : `${seg.reps}`;
}

/** Sets of one side, grouped by weight: "40 × 8, 8, 7", drops as "40 × 7 + 30 × 4". */
function summaryOf(ex, sets) {
  const weighted = usesWeight(ex);
  const parts = [];
  let curW, cur = [];
  const flush = () => {
    if (cur.length) parts.push(curW != null ? `${fmtNum(curW)} × ${cur.join(', ')}` : cur.join(', '));
    cur = [];
  };
  for (const segs of sets) {
    if (segs.length > 1) {
      flush();
      curW = undefined;
      parts.push(segs.map((seg) => segText(seg, ex)).join(' + '));
      continue;
    }
    const seg = segs[0];
    const w = weighted ? seg.weight ?? null : null;
    if (w !== curW) { flush(); curW = w; }
    cur.push(amountText(seg, ex));
  }
  flush();
  return parts.join(' · ');
}

/** "40 × 8, 8, 7 each arm" when both sides match, else "R 40 × 8, 8 · L 40 × 8, 7". */
export function setsSummary(ex) {
  const done = ex.sets.filter((st) => st.status === 'done' && st.segments.length);
  if (!done.length) return '';
  if (!ex.per_side) return summaryOf(ex, done.map((st) => st.segments));
  const [r, l] = SIDES.map((side) => summaryOf(ex, done.map((st) => sideSegments(st, side)).filter((g) => g.length)));
  return r === l ? `${r} each ${ex.per_side}` : `R ${r || '–'}  ·  L ${l || '–'}`;
}

/** One set, compact, for the overview: "40×8+30×3", per side "40×8" or "R 40×8 L 35×8". */
export function setLabel(ex, st) {
  const one = (segs) => segs.map((g) => (g.weight != null && usesWeight(ex) ? `${fmtNum(g.weight)}×` : '') +
    (ex.type === 'timed' ? `${g.seconds}s` : g.reps)).join('+');
  if (!ex.per_side) return one(st.segments);
  const [r, l] = SIDES.map((side) => one(sideSegments(st, side)));
  return r === l ? r : `R ${r || '–'} L ${l || '–'}`;
}

/** The most recent finished log (other than excludeId) with a done set of this exercise. */
export function lastFor(logs, exId, excludeId) {
  let best = null;
  for (const log of logs) {
    if (log.id === excludeId || !log.finished) continue;
    const ex = log.exercises.find((x) => x.id === exId);
    if (!ex || !ex.sets.some((s) => s.status === 'done' && s.segments.length)) continue;
    if (!best || log.date > best.log.date || (log.date === best.log.date && log.finished > best.log.finished))
      best = { log, ex };
  }
  return best;
}

/**
 * Notes from the last finished session of this kind (same session id, any version):
 * { log, notes, exercises: [{id, name, note}] }, or null when that session left none.
 * Only the previous session counts: older notes are not carried forward.
 */
export function lastNotes(logs, sessionId, excludeId) {
  let prev = null;
  for (const log of logs) {
    if (log.id === excludeId || !log.finished || log.session !== sessionId) continue;
    if (!prev || log.date > prev.date || (log.date === prev.date && log.finished > prev.finished)) prev = log;
  }
  if (!prev) return null;
  const notes = (prev.notes || '').trim();
  const exercises = prev.exercises.filter((x) => (x.note || '').trim())
    .map((x) => ({ id: x.id, name: x.name, note: x.note.trim() }));
  return notes || exercises.length ? { log: prev, notes, exercises } : null;
}

export function logPath(log, n = 1, dir = 'strength/log') {
  const d = dir.replace(/^\/+|\/+$/g, '');
  return `${d ? d + '/' : ''}${log.date}-${log.session}${n > 1 ? `-${n}` : ''}.json`;
}

// ---------- CSV export: one row per set segment ----------
const CSV_COLS = ['date', 'session', 'session_name', 'version', 'week', 'recovery', 'pair', 'exercise_id',
  'exercise', 'muscle', 'type', 'per_side', 'set', 'status', 'side', 'segment', 'weight', 'reps', 'seconds', 'units'];

function csvCell(v) {
  if (v == null) return '';
  const t = String(v);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function logsToCSV(logs) {
  const rows = [CSV_COLS.join(',')];
  for (const log of [...logs].sort((a, b) => (a.date + a.started).localeCompare(b.date + b.started))) {
    for (const ex of log.exercises) {
      for (const st of ex.sets) {
        const segs = st.segments.length ? st.segments : [{}];
        const seen = {};
        segs.forEach((seg) => {
          const k = (seen[seg.side || ''] = (seen[seg.side || ''] || 0) + 1);
          const row = {
            date: log.date, session: log.session, session_name: log.session_name, version: log.version,
            week: log.week, recovery: log.recovery ? 'yes' : 'no', pair: ex.pair, exercise_id: ex.id,
            exercise: ex.name, muscle: ex.muscle, type: ex.type, per_side: ex.per_side, set: st.set,
            status: st.status, side: seg.side, segment: st.segments.length ? k : '', weight: seg.weight,
            reps: seg.reps, seconds: seg.seconds, units: log.units,
          };
          rows.push(CSV_COLS.map((c) => csvCell(row[c])).join(','));
        });
      }
    }
  }
  return rows.join('\n') + '\n';
}

// ---------- program validation (see docs/program-format.md) ----------
const TYPES = ['weighted', 'bodyweight', 'timed'];
const PER_SIDE = ['arm', 'leg', 'side'];

/** Returns a list of problems; empty means the program is usable. */
export function validateProgram(p) {
  const errs = [];
  const err = (m) => errs.push(m);
  if (!p || typeof p !== 'object') return ['Not a JSON object'];
  if (p.schema !== 1) err('schema must be 1');
  const plan = p.plan;
  if (!plan || typeof plan !== 'object') return [...errs, 'plan is missing'];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.start || '') || isNaN(isoToUTC(plan.start))) err('plan.start must be a date like 2027-01-04');
  else if (new Date(isoToUTC(plan.start)).getUTCDay() !== 1) err('plan.start should be a Monday');
  if (!Number.isInteger(plan.weeks) || plan.weeks < 1) err('plan.weeks must be a whole number ≥ 1');
  if (!plan.versions || typeof plan.versions !== 'object' || !Object.keys(plan.versions).length) err('plan.versions must map each version to its weeks');
  if (!p.versions || typeof p.versions !== 'object') return [...errs, 'versions is missing'];
  if (plan.versions && Number.isInteger(plan.weeks)) {
    for (let w = 1; w <= plan.weeks; w++) {
      const owners = Object.entries(plan.versions).filter(([, ws]) => Array.isArray(ws) && ws.includes(w)).map(([v]) => v);
      if (owners.length !== 1) err(`week ${w} must belong to exactly one version (found ${owners.length ? owners.join(', ') : 'none'})`);
    }
    for (const v of Object.keys(plan.versions)) if (!p.versions[v]) err(`plan.versions names version ${v}, but versions.${v} is missing`);
  }
  if (plan.recovery_weeks && !Array.isArray(plan.recovery_weeks)) err('plan.recovery_weeks must be a list of week numbers');
  if (plan.recovery) {
    const r = plan.recovery;
    if (r.set_factor != null && !(r.set_factor > 0 && r.set_factor <= 1)) err('plan.recovery.set_factor must be between 0 and 1');
    if (r.rounding != null && !['up', 'down', 'nearest'].includes(r.rounding)) err('plan.recovery.rounding must be up, down or nearest');
  }
  for (const [v, ver] of Object.entries(p.versions)) {
    if (!ver || !Array.isArray(ver.sessions) || !ver.sessions.length) { err(`versions.${v}.sessions must be a non-empty list`); continue; }
    const ids = new Set();
    for (const [i, s] of ver.sessions.entries()) {
      const where = `versions.${v}.sessions[${i}]`;
      if (!s.id || !/^[a-z0-9-]+$/.test(s.id)) err(`${where}.id must be lowercase letters, digits and dashes`);
      if (ids.has(s.id)) err(`${where}.id "${s.id}" is used twice`);
      ids.add(s.id);
      if (!s.name) err(`${where}.name is missing`);
      if (!Array.isArray(s.exercises) || !s.exercises.length) { err(`${where}.exercises must be a non-empty list`); continue; }
      for (const [j, ex] of s.exercises.entries()) {
        const w = `${s.id || where} › ${ex.name || `exercise ${j + 1}`}`;
        if (!ex.id || !/^[a-z0-9-]+$/.test(ex.id)) err(`${w}: id must be lowercase letters, digits and dashes`);
        if (!ex.name) err(`${w}: name is missing`);
        if (!/^\d+[a-z]?$/.test(ex.pair || '')) err(`${w}: pair must look like 1, 2a or 2b`);
        if (!Number.isInteger(ex.sets) || ex.sets < 1) err(`${w}: sets must be a whole number ≥ 1`);
        if (!TYPES.includes(ex.type)) err(`${w}: type must be ${TYPES.join(', ')}`);
        if (ex.per_side != null && !PER_SIDE.includes(ex.per_side)) err(`${w}: per_side must be ${PER_SIDE.join(', ')}`);
        if (ex.finisher) {
          if (!ex.target) err(`${w}: a finisher needs a target, e.g. "near failure"`);
        } else if (!(Number.isInteger(ex.min) && Number.isInteger(ex.max) && ex.min >= 1 && ex.max >= ex.min)) {
          err(`${w}: min and max must be whole numbers with min ≤ max`);
        }
      }
    }
  }
  return errs;
}
