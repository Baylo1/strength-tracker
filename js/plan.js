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

/** Sets planned for an exercise: recovery weeks halve them (3 → 2, 2 → 1) and drop the finisher. */
export function plannedSets(ex, recovery) {
  if (!recovery) return ex.sets;
  return ex.finisher ? 0 : Math.ceil(ex.sets / 2);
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
      const n = plannedSets(ex, info.recovery);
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
    schema: 1,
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

/** "40 × 8, 8, 7" — or "40 × 8, 8 · 35 × 7", drops as "40 × 7 + 30 × 4". */
export function setsSummary(ex) {
  const done = ex.sets.filter((s) => s.status === 'done' && s.segments.length);
  if (!done.length) return '';
  const weighted = usesWeight(ex);
  const parts = [];
  let curW, cur = [];
  const flush = () => {
    if (cur.length) parts.push(curW != null ? `${fmtNum(curW)} × ${cur.join(', ')}` : cur.join(', '));
    cur = [];
  };
  for (const s of done) {
    if (s.segments.length > 1) {
      flush();
      curW = undefined;
      parts.push(s.segments.map((seg) => segText(seg, ex)).join(' + '));
      continue;
    }
    const seg = s.segments[0];
    const w = weighted ? seg.weight ?? null : null;
    const amt = ex.type === 'timed' ? `${seg.seconds} s` : `${seg.reps}`;
    if (w !== curW) { flush(); curW = w; }
    cur.push(amt);
  }
  flush();
  let out = parts.join(' · ');
  if (ex.per_side) out += ` each ${ex.per_side}`;
  return out;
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

export function logPath(log, n = 1) {
  return `strength/log/${log.date}-${log.session}${n > 1 ? `-${n}` : ''}.json`;
}
