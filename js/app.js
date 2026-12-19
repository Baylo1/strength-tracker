import {
  localISO, resolveWeek, newSession, buildSteps, sessionCounts, usesWeight, targetText,
  setsSummary, lastFor, plannedSets, logsToCSV, sortSessions, SIDES, sideSegments, setLabel, lastNotes,
} from './plan.js';
import {
  store, mockForced, refreshProgram, pullLogs, uploadPending, pendingCount, testConnection,
  DEFAULT_SETTINGS, githubConfigured, importProgram, noteAuthError, serialise, paths,
} from './store.js';

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

let status = ''; // one-line sync status shown on home
let sheet = null; // {title, body} for the description sheet, or {kind: 'note', e} for an exercise note
let stopwatch = null; // {start, acc, target, beeped} for timed holds; never writes the seconds

// ---------- routing ----------
function route() {
  const r = location.hash.replace(/^#\/?/, '') || 'home';
  const cur = store.current();
  if ((r === 'set' || r === 'overview' || r === 'finish') && !cur) return go('home');
  ({ home: renderHome, set: renderSet, overview: renderOverview, finish: renderFinish, settings: renderSettings }[r] || renderHome)();
}
// Render at once (a hashchange would land a tick later, after a quick second tap).
function go(r) {
  if (location.hash !== `#/${r}`) history.pushState(null, '', `#/${r}`);
  stopwatch = null;
  route();
}
window.addEventListener('popstate', () => { stopwatch = null; sheet = null; route(); });

function program() {
  const p = store.program();
  return p && p.data;
}

// ---------- home ----------
function renderHome() {
  const p = program();
  const cur = store.current();
  const s = store.settings();
  const pending = pendingCount();
  const mock = s.mock || mockForced();
  let body = '';

  const authError = store.sync().authError;
  if (authError && githubConfigured(s)) {
    body += `<div class="card warn"><h2>GitHub problem</h2><p>${esc(authError)}</p>
      <p class="muted small">Sessions are safe on the phone and will upload once this is fixed.</p>
      <button class="btn" data-act="settings">Open Settings</button></div>`;
  }
  if (!p) {
    body += githubConfigured(s)
      ? `<div class="card warn"><h2>Loading your program…</h2>
          <p class="muted">From <code>${esc(paths(s).program)}</code>. If this doesn't go away, check Settings.</p>
          <button class="btn" data-act="settings">Open Settings</button></div>`
      : `<div class="card warn"><h2>Get started</h2>
          <p>The app needs a program file: your sessions, exercises, sets and weeks.</p>
          <div class="stack">
            <button class="btn primary" data-act="import">Import a program file</button>
            <button class="btn" data-act="sample">Try the sample program</button>
            <button class="btn" data-act="settings">Connect a GitHub repo</button>
          </div>
          <p class="muted small">Without GitHub, sessions are kept on this phone; export them from Settings to back up.</p></div>`;
  } else {
    const ov = store.override();
    const info = resolveWeek(p.plan, localISO(), ov);
    const weeksOpts = Array.from({ length: p.plan.weeks }, (_, i) => i + 1)
      .map((w) => `<option value="${w}" ${ov.week === w ? 'selected' : ''}>Week ${w}${(p.plan.recovery_weeks || []).includes(w) ? ' (rec)' : ''}</option>`).join('');
    const verOpts = Object.keys(p.versions).map((v) => `<option value="${v}" ${ov.version === v ? 'selected' : ''}>${v}</option>`).join('');
    let when = '';
    if (info.raw < 1 && !ov.week) when = `<p class="muted">Plan starts ${fmtDate(p.plan.start)}: showing week 1.</p>`;
    if (info.raw > p.plan.weeks && !ov.week) when = `<p class="muted">Past the end of the plan: showing week ${p.plan.weeks}.</p>`;
    body += `<div class="card">
      <div class="row between"><div>
        <div class="muted">${esc(fmtDate(localISO()))}</div>
        <h2 class="wk">Week ${info.week} · Version ${info.version}${info.recovery ? ' <span class="tag rec">Recovery</span>' : ''}${info.overridden ? ' <span class="tag">manual</span>' : ''}</h2>
      </div></div>
      ${when}
      ${info.recovery ? `<p class="muted">Recovery week: ${esc(p.plan.recovery_rule || 'fewer sets this week.')}</p>` : ''}
      <details ${info.overridden ? 'open' : ''}><summary>Change week or version</summary>
        <div class="row gap">
          <label>Week <select data-ov="week"><option value="">From date</option>${weeksOpts}</select></label>
          <label>Version <select data-ov="version"><option value="">From week</option>${verOpts}</select></label>
        </div>
      </details></div>`;

    if (cur) {
      const c = sessionCounts(cur.log);
      body += `<div class="card resume"><h2>In progress</h2>
        <p>${esc(cur.log.session_name)} ${esc(cur.log.version)} · week ${cur.log.week} · ${c.done + c.skipped}/${c.total} sets</p>
        <div class="row gap"><button class="btn primary" data-act="resume">Resume</button>
        <button class="btn" data-act="overview">Overview</button></div></div>`;
    } else {
      const sessions = sortSessions(p.versions[info.version].sessions);
      body += `<h3 class="section">Start a session</h3>`;
      body += sessions.map((sess) => {
        const n = sess.exercises.reduce((a, ex) => a + plannedSets(ex, info.recovery, p.plan.recovery), 0);
        const meta = [sess.day, `${n} sets`, sess.details].filter(Boolean).join(' · ');
        return `<button class="session-btn" data-start="${esc(sess.id)}">
          <span class="name">${esc(sess.name)}${Object.keys(p.versions).length > 1 ? ` ${esc(info.version)}` : ''}</span>
          <span class="muted">${esc(meta)}</span></button>`;
      }).join('');
    }
  }

  const logs = store.logs().slice().sort((a, b) => (b.finished || '').localeCompare(a.finished || '')).slice(0, 6);
  const gh = githubConfigured(s);
  const total = store.logs().length;
  const syncLine = !total ? '<p class="sync muted">None yet</p>'
    : !gh ? `<p class="sync muted">${total} kept on this phone <button class="btn small" data-act="export-json">Export</button></p>`
    : pending ? `<p class="sync pending">${pending} waiting to upload <button class="btn small" data-act="upload">Upload now</button></p>`
    : '<p class="sync ok">All uploaded to GitHub</p>';
  body += `<h3 class="section">Saved sessions</h3><div class="card">
    ${syncLine}
    ${status ? `<p class="muted small">${esc(status)}</p>` : ''}
    ${logs.map((l) => {
      const c = sessionCounts(l);
      const up = l._meta && l._meta.uploaded;
      return `<div class="hist"><span>${esc(fmtDate(l.date))} · ${esc(l.session_name)} ${esc(l.version)}</span>
        <span class="muted">${c.done}/${c.total}${gh ? (up ? ' ✓' : ' ⏳') : ''}</span></div>`;
    }).join('')}</div>`;

  $app.innerHTML = `<header class="bar"><span></span><h1>Strength${mock ? ' <span class="tag mock">mock</span>' : ''}</h1>
    <button class="icon" data-act="settings" aria-label="Settings">⚙︎</button></header>
    <main>${body}</main>`;
}

// ---------- session state ----------
function saveCur(cur) {
  store.saveCurrent(cur);
}
function stepsOf(cur) {
  return buildSteps(cur.log.exercises);
}
function firstTodo(cur, from = 0) {
  const steps = stepsOf(cur);
  for (let i = from; i < steps.length; i++) {
    const { e, s } = steps[i];
    if (cur.log.exercises[e].sets[s].status === 'todo') return i;
  }
  for (let i = 0; i < from; i++) {
    const { e, s } = steps[i];
    if (cur.log.exercises[e].sets[s].status === 'todo') return i;
  }
  return -1;
}

function startSession(id) {
  const p = program();
  const info = resolveWeek(p.plan, localISO(), store.override());
  const log = newSession(p, id, info);
  saveCur({ log, cursor: 0, rest: null, draft: null });
  wake(true);
  go('set');
}

// The most recent weight for this move (and side): this session first, then last time.
function lastWeight(cur, ex, s, side) {
  for (let i = s - 1; i >= 0; i--) {
    const prev = ex.sets[i];
    const g = prev.status === 'done' && sideSegments(prev, side)[0];
    if (g && g.weight != null) return g.weight;
  }
  const last = lastFor(store.logs(), ex.id, cur.log.id);
  if (last) {
    for (const st of last.ex.sets) {
      const g = st.status === 'done' && (sideSegments(st, side)[0] || st.segments[0]);
      if (g && g.weight != null) return g.weight;
    }
  }
  return null;
}

// Default values for the set at the cursor: one segment, or right then left for a per-side move.
function defaults(cur, e, s) {
  const ex = cur.log.exercises[e];
  const set = ex.sets[s];
  if (set.status === 'done' && set.segments.length) return set.segments.map((x) => ({ ...x }));
  const one = (side) => {
    const seg = side ? { side } : {};
    if (usesWeight(ex)) seg.weight = lastWeight(cur, ex, s, side);
    if (ex.type === 'timed') return { ...seg, seconds: ex.min };
    let reps = ex.min;
    if (ex.finisher) {
      const last = lastFor(store.logs(), ex.id, cur.log.id);
      const ls = last && last.ex.sets.find((x) => x.status === 'done' && x.segments[0]);
      reps = ls ? ls.segments[0].reps : 10;
    }
    return { ...seg, reps };
  };
  return ex.per_side ? SIDES.map(one) : [one(null)];
}

function draftFor(cur, i) {
  const { e, s } = stepsOf(cur)[i];
  const ex = cur.log.exercises[e];
  const d = cur.draft;
  // a draft saved before sides were recorded separately is dropped
  if (d && d.i === i && (!ex.per_side || d.segments.every((g) => g.side))) return d.segments;
  return defaults(cur, e, s);
}

// Timed holds: a stopwatch for reference only. The seconds are typed in by hand.
function swElapsed() {
  if (!stopwatch) return 0;
  return Math.floor((stopwatch.acc + (stopwatch.start ? Date.now() - stopwatch.start : 0)) / 1000);
}

// ---------- notes ----------
// Last time's notes for this kind of session, as a card (open on the first set, folded later).
function prevNotesCard(cur, open) {
  const prev = lastNotes(store.logs(), cur.log.session, cur.log.id);
  if (!prev) return '';
  const ver = prev.log.version !== cur.log.version ? ` ${esc(prev.log.version)}` : '';
  return `<details class="card notes-prev" ${open ? 'open' : ''}>
    <summary>Notes from last time <span class="muted">(${esc(fmtDate(prev.log.date))}${ver})</span></summary>
    ${prev.notes ? `<p class="note-text">${esc(prev.notes)}</p>` : ''}
    ${prev.exercises.map((x) => `<p class="note-text"><b>${esc(x.name)}:</b> ${esc(x.note)}</p>`).join('')}
  </details>`;
}

function noteSheet(cur) {
  const ex = cur.log.exercises[sheet.e];
  return `<div class="sheet-bg" data-act="close-sheet"><div class="sheet" role="dialog">
    <h2>Note: ${esc(ex.name)}</h2>
    <p class="muted small">For next time: how it felt, a set cut short, a weight to change. Tap the mic on the keyboard to dictate.</p>
    <textarea id="note-text" rows="5" autocapitalize="sentences" placeholder="e.g. Cut set 3 short, left shoulder twinge. Stay at 25 lb next time.">${esc(ex.note || '')}</textarea>
    <div class="row gap"><button class="btn primary" data-act="note-save">Save note</button>
    <button class="btn" data-act="close-sheet">Cancel</button></div></div></div>`;
}

// ---------- set screen ----------
function renderSet() {
  const cur = store.current();
  const steps = stepsOf(cur);
  if (!steps.length) return go('overview');
  const i = Math.min(cur.cursor, steps.length - 1);
  const { e, s } = steps[i];
  const ex = cur.log.exercises[e];
  const set = ex.sets[s];
  const segs = draftFor(cur, i);
  const c = sessionCounts(cur.log);
  const last = lastFor(store.logs(), ex.id, cur.log.id);
  const lastLine = last ? `Last: ${esc(setsSummary(last.ex))} <span class="muted">(${esc(fmtDate(last.log.date))})</span>` : 'Last: first time';
  const lastNote = last && (last.ex.note || '').trim();
  const today = setsSummary(ex);
  const weighted = usesWeight(ex);
  const side = ex.per_side ? ` each ${ex.per_side}` : '';
  const next = steps[i + 1] ? cur.log.exercises[steps[i + 1].e] : null;

  const units = esc(cur.log.units || 'lb');
  const segRow = (seg, k, isDrop) => `
    <div class="seg" data-k="${k}"${seg.side ? ` data-side="${seg.side}"` : ''}>
      ${isDrop ? '<div class="seg-label">Drop</div>' : ''}
      ${weighted ? `<label class="weight"><span>Weight</span>
        <input type="number" inputmode="decimal" step="any" min="0" data-f="weight" value="${seg.weight ?? ''}" placeholder="–"><em>${units}</em></label>` : ''}
      ${ex.type === 'timed'
        ? `<div class="stepper"><span>Seconds</span>
            <button class="step" data-step="seconds" data-d="-5" aria-label="5 s less">▼</button>
            <input type="number" inputmode="numeric" data-f="seconds" value="${seg.seconds ?? ''}">
            <button class="step" data-step="seconds" data-d="5" aria-label="5 s more">▲</button></div>`
        : `<div class="stepper"><span>Reps</span>
            <button class="step" data-step="reps" data-d="-1" aria-label="one rep less">▼</button>
            <input type="number" inputmode="numeric" data-f="reps" value="${seg.reps ?? ''}">
            <button class="step" data-step="reps" data-d="1" aria-label="one rep more">▲</button></div>`}
      ${isDrop ? `<button class="icon rm" data-rmseg="${k}" aria-label="Remove drop">✕</button>` : ''}
    </div>`;
  const canDrop = weighted && ex.type !== 'timed';
  const dropBtn = (side) => (canDrop ? `<button class="btn small ghost" data-act="drop"${side ? ` data-side="${side}"` : ''}>+ drop</button>` : '');
  let segRows;
  if (ex.per_side) {
    segRows = SIDES.map((sd) => {
      const rows = segs.map((g, k) => [g, k]).filter(([g]) => g.side === sd);
      return `<div class="side-block"><div class="side-head">${sd === 'right' ? 'Right' : 'Left'} ${esc(ex.per_side)}</div>
        ${rows.map(([g, k], n) => segRow(g, k, n > 0)).join('')}${dropBtn(sd)}</div>`;
    }).join('');
  } else {
    segRows = segs.map((g, k) => segRow(g, k, k > 0)).join('') + dropBtn(null);
  }

  let timer = '';
  if (ex.type === 'timed') {
    const running = Boolean(stopwatch && stopwatch.start);
    const el = swElapsed();
    timer = `<div class="bigtimer${running ? ' running' : ''}">
      <div class="sw" id="sw">${clock(el)}</div>
      <p class="muted small">Target ${ex.min}–${ex.max} s${side}. Enter the times below yourself.</p>
      <div class="row gap center">
        <button class="btn ${running ? '' : 'primary'}" data-act="sw-toggle">${running ? 'Stop' : el ? 'Resume' : '▶ Start timer'}</button>
        ${el && !running ? '<button class="btn" data-act="sw-reset">Reset</button>' : ''}
      </div></div>`;
  }

  $app.innerHTML = `<header class="bar">
      <button class="icon" data-act="home" aria-label="Home">⌂</button>
      <div class="title"><div>${esc(cur.log.session_name)} ${esc(cur.log.version)} · Wk ${cur.log.week}${cur.log.recovery ? ' rec' : ''}</div>
      <div class="muted small">${c.done + c.skipped} of ${c.total} sets</div></div>
      <button class="icon" data-act="overview" aria-label="Overview">☰</button></header>
    ${restBanner(cur)}
    <main class="setscreen">
      ${c.done + c.skipped === 0 ? prevNotesCard(cur, true) : ''}
      <div class="card ex">
        <div class="row between"><span class="pair">${esc(ex.pair)}</span>
          <button class="icon info" data-act="desc" aria-label="How to do it">ⓘ</button></div>
        <h2 class="exname" data-act="desc">${esc(ex.name)}${ex.finisher ? ' <span class="tag">finisher</span>' : ''}</h2>
        <p class="target">Set ${s + 1} of ${ex.sets.length} · ${esc(targetText(ex))}
          ${set.status !== 'todo' ? `<span class="tag ${set.status}">${set.status}</span>` : ''}</p>
        <p class="last">${lastLine}${today ? `<br>Today: ${esc(today)}` : ''}</p>
        ${lastNote ? `<p class="note-prev">Last time's note: ${esc(lastNote)}</p>` : ''}
        ${timer}
        ${segRows}
        <div class="note-row">${ex.note ? `<p class="note-cur">Note: ${esc(ex.note)}</p>` : ''}
          <button class="btn small ghost" data-act="note">${ex.note ? '✎ Edit note' : '✎ Add a note'}</button></div>
      </div>
      ${next ? `<p class="muted next">Next: ${esc(next.pair)} ${esc(next.name)}</p>` : '<p class="muted next">Last set</p>'}
    </main>
    <footer class="actions">
      <button class="btn" data-act="back" ${i === 0 ? 'disabled' : ''}>Back</button>
      <button class="btn" data-act="skip">Skip</button>
      <button class="btn primary" data-act="log">${set.status === 'done' ? 'Save' : 'Log set'}</button>
    </footer>
    ${sheet && sheet.kind === 'note' ? noteSheet(cur) : ''}
    ${sheet && sheet.kind !== 'note' ? `<div class="sheet-bg" data-act="close-sheet"><div class="sheet" role="dialog">
      <h2>${esc(sheet.title)}</h2><p>${esc(sheet.body)}</p>
      <button class="btn" data-act="close-sheet">Close</button></div></div>` : ''}`;
  tick();
}

function readSegments() {
  return [...$app.querySelectorAll('.seg')].map((row) => {
    const seg = row.dataset.side ? { side: row.dataset.side } : {};
    row.querySelectorAll('input[data-f]').forEach((inp) => {
      const v = inp.value.trim();
      seg[inp.dataset.f] = v === '' ? null : Number(v);
    });
    return seg;
  });
}

function saveDraft() {
  const cur = store.current();
  if (!cur || !$app.querySelector('.seg')) return;
  cur.draft = { i: cur.cursor, segments: readSegments() };
  saveCur(cur);
}

function validSegments(ex, segs) {
  if (ex.per_side && SIDES.some((sd) => !segs.some((g) => g.side === sd))) return 'Enter both sides';
  for (const seg of segs) {
    if (ex.type === 'timed' ? !(seg.seconds > 0) : !(seg.reps >= 0 && seg.reps !== null)) return 'Enter the ' + (ex.type === 'timed' ? 'seconds' : 'reps');
    if (usesWeight(ex) && !(seg.weight > 0)) return 'Enter the weight';
  }
  return null;
}

function logSet(skip = false) {
  const cur = store.current();
  const steps = stepsOf(cur);
  const i = cur.cursor;
  const { e, s } = steps[i];
  const ex = cur.log.exercises[e];
  const set = ex.sets[s];
  const wasDone = set.status === 'done';
  if (skip) {
    set.status = 'skipped';
    set.segments = [];
  } else {
    const segs = readSegments();
    const err = validSegments(ex, segs);
    if (err) return toast(err);
    set.status = 'done';
    set.segments = segs;
  }
  set.time = new Date().toISOString();
  cur.draft = null;
  stopwatch = null;
  // rest: after a logged set, unless the next step is the partner move in the same pair round
  const nextI = firstTodo(cur, i + 1);
  if (!skip && !wasDone && nextI !== -1) {
    const settings = store.settings();
    const nxt = steps[nextI];
    const samePairRound = nextI === i + 1 && nxt.s === s && parseInt(cur.log.exercises[nxt.e].pair, 10) === parseInt(ex.pair, 10);
    if (!samePairRound || settings.restInPairs) {
      const secs = ex.rest || settings.rest;
      cur.rest = { ends: Date.now() + secs * 1000, total: secs, alerted: false };
    } else cur.rest = null;
  }
  if (nextI === -1) {
    cur.rest = null;
    saveCur(cur);
    return go('overview');
  }
  cur.cursor = nextI;
  saveCur(cur);
  renderSet();
}

// ---------- rest timer ----------
function restBanner(cur) {
  if (!cur.rest) return '';
  return `<div class="rest" id="rest">
    <span class="label">Rest</span><span class="t" id="rest-t"></span>
    <button class="btn small" data-rest="-15">−15</button>
    <button class="btn small" data-rest="15">+15</button>
    <button class="btn small" data-act="rest-done">Done</button></div>`;
}

let audioCtx = null;
function unlockAudio() {
  if (!audioCtx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (C) audioCtx = new C();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function beep() {
  if (!audioCtx || !store.settings().sound) return;
  const t0 = audioCtx.currentTime;
  [0, 0.25, 0.5].forEach((d, k) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = k === 2 ? 1320 : 880;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.4, t0 + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + d);
    o.stop(t0 + d + 0.2);
  });
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

function tick() {
  const cur = store.current();
  const el = document.getElementById('rest-t');
  if (cur && cur.rest && el) {
    const left = Math.ceil((cur.rest.ends - Date.now()) / 1000);
    const banner = document.getElementById('rest');
    if (left > 0) {
      el.textContent = clock(left);
      banner.querySelector('.label').textContent = 'Rest';
      banner.classList.remove('over');
    } else {
      const over = Math.floor((Date.now() - cur.rest.ends) / 1000);
      el.textContent = over > 0 && over < 600 ? `+${clock(over)}` : '';
      banner.querySelector('.label').textContent = 'Go!';
      banner.classList.add('over');
      if (!cur.rest.alerted) {
        cur.rest.alerted = true;
        saveCur(cur);
        beep();
      }
    }
  }
  const sw = document.getElementById('sw');
  if (stopwatch && stopwatch.start && sw) {
    const secs = swElapsed();
    sw.textContent = clock(secs);
    if (!stopwatch.beeped && secs >= stopwatch.target) {
      stopwatch.beeped = true; // reached the bottom of the target range
      beep();
    }
  }
}
setInterval(tick, 250);

let wakeLock = null;
async function wake(on) {
  try {
    if (on && store.settings().wakeLock && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* not supported or refused: fine */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (store.current()) wake(true);
    tick();
    sync();
  }
});

// ---------- overview ----------
function renderOverview() {
  const cur = store.current();
  const steps = stepsOf(cur);
  const idx = new Map(steps.map((st, i) => [`${st.e}:${st.s}`, i]));
  const c = sessionCounts(cur.log);
  const rows = cur.log.exercises.map((ex, e) => `
    <div class="ov-ex"><div class="ov-name"><span class="pair">${esc(ex.pair)}</span> ${esc(ex.name)}
      <span class="muted small">${esc(targetText(ex))}</span></div>
      <div class="chips">${ex.sets.map((st, s) => {
        const label = st.status === 'done'
          ? setLabel(ex, st)
          : st.status === 'skipped' ? 'skipped' : `set ${s + 1}`;
        return `<button class="chip ${st.status}" data-goto="${idx.get(`${e}:${s}`)}">${esc(label)}</button>`;
      }).join('')}</div>${ex.note ? `<p class="note-cur small">Note: ${esc(ex.note)}</p>` : ''}</div>`).join('');
  const complete = c.todo === 0;
  $app.innerHTML = `<header class="bar">
      <button class="icon" data-act="home" aria-label="Home">⌂</button>
      <div class="title"><div>${esc(cur.log.session_name)} ${esc(cur.log.version)} · Wk ${cur.log.week}${cur.log.recovery ? ' rec' : ''}</div>
      <div class="muted small">${c.done} done · ${c.skipped} skipped · ${c.todo} to do</div></div>
      <span></span></header>
    ${restBanner(cur)}
    <main>${prevNotesCard(cur, false)}<p class="muted small">Tap a set to log or edit it.</p>${rows}
      <button class="btn danger ghost wide" data-act="discard">Discard session</button></main>
    <footer class="actions">
      ${complete ? '' : '<button class="btn" data-act="resume">Continue</button>'}
      <button class="btn primary" data-act="finish">${complete ? 'Finish & save' : 'Finish early'}</button>
    </footer>`;
  tick();
}

// Finishing goes through a notes screen; nothing is saved until "Save session".
function finish() {
  const cur = store.current();
  const c = sessionCounts(cur.log);
  if (c.todo && !confirm(`Finish now? ${c.todo} set${c.todo > 1 ? 's' : ''} not done will be saved as skipped.`)) return;
  go('finish');
}

function renderFinish() {
  const cur = store.current();
  const c = sessionCounts(cur.log);
  const exNotes = cur.log.exercises.filter((x) => x.note);
  $app.innerHTML = `<header class="bar">
      <button class="icon" data-act="overview" aria-label="Back to overview">‹</button>
      <div class="title"><div>${esc(cur.log.session_name)} ${esc(cur.log.version)} · Wk ${cur.log.week}${cur.log.recovery ? ' rec' : ''}</div>
      <div class="muted small">${c.done} done · ${c.skipped + c.todo} skipped</div></div>
      <span></span></header>
    <main>
      <div class="card form">
        <label for="log-notes"><span class="h">How did it go?</span></label>
        <p class="muted small">Thoughts on today and what to bear in mind next time. Optional. Tap the mic on the keyboard to dictate.</p>
        <textarea id="log-notes" rows="7" autocapitalize="sentences"
          placeholder="e.g. Felt strong, should have gone heavier on the press. Go easier on lunges next time.">${esc(cur.log.notes || '')}</textarea>
      </div>
      ${exNotes.length ? `<h3 class="section">Your notes on moves</h3><div class="card">
        ${exNotes.map((x) => `<p class="note-text"><b>${esc(x.name)}:</b> ${esc(x.note)}</p>`).join('')}
        <p class="muted small">To change one, go back, tap any set of that move and use Edit note.</p></div>` : ''}
    </main>
    <footer class="actions">
      <button class="btn" data-act="overview">Back</button>
      <button class="btn primary" data-act="save-session">Save session</button>
    </footer>`;
}

function saveSession() {
  const cur = store.current();
  const box = document.getElementById('log-notes');
  const notes = (box ? box.value : cur.log.notes || '').trim();
  if (notes) cur.log.notes = notes; else delete cur.log.notes;
  const c = sessionCounts(cur.log);
  for (const ex of cur.log.exercises) for (const s of ex.sets) if (s.status === 'todo') s.status = 'skipped';
  cur.log.finished = new Date().toISOString();
  cur.log.finished_early = c.todo > 0;
  const logs = store.logs();
  logs.push({ ...cur.log, _meta: { uploaded: false } });
  store.saveLogs(logs);
  store.saveCurrent(null);
  wake(false);
  status = 'Saved on the phone.';
  go('home');
  sync();
}

// ---------- settings ----------
function renderSettings() {
  const s = store.settings();
  const p = store.program();
  const gh = githubConfigured(s);
  const n = store.logs().length;
  const src = !p ? 'none loaded'
    : p.source === 'file' ? `imported from ${esc(p.name || 'a file')}`
    : p.source === 'sample' ? 'the sample program'
    : `${esc(p.name)} from ${p.source === 'mock' ? 'the mock repo' : 'GitHub'}`;
  $app.innerHTML = `<header class="bar"><button class="icon" data-act="home" aria-label="Home">‹</button>
    <h1>Settings</h1><span></span></header>
    <main><form id="settings">
    <h3 class="section">During a session</h3>
    <div class="card form">
      <label>Rest between sets (s)<input type="number" inputmode="numeric" name="rest" min="15" max="300" value="${s.rest}"></label>
      <label class="check"><input type="checkbox" name="restInPairs" ${s.restInPairs ? 'checked' : ''}> Also rest between the two moves of a pair</label>
      <label class="check"><input type="checkbox" name="sound" ${s.sound ? 'checked' : ''}> Beep when rest is over</label>
      <label class="check"><input type="checkbox" name="wakeLock" ${s.wakeLock ? 'checked' : ''}> Keep the screen on during a session</label>
      <button class="btn primary" type="submit">Save</button>
    </div>
    <h3 class="section">GitHub repo (optional)</h3>
    <div class="card form">
      <p class="muted small">Set once. The app reads your program from this repo and saves each finished
        session there as a JSON file. Use a <b>private</b> repo. Leave blank to keep everything on this phone.</p>
      <label>Owner<input name="owner" value="${esc(s.owner)}" placeholder="your GitHub user name" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Repo name<input name="repo" value="${esc(s.repo)}" placeholder="training" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Branch<input name="branch" value="${esc(s.branch)}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Program file<input name="programPath" value="${esc(s.programPath)}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Log folder<input name="logDir" value="${esc(s.logDir)}" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label>Token<input type="password" name="token" value="${esc(s.token)}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="github_pat_…"></label>
      <p class="muted small">A fine-grained personal access token for this one repo, with Contents read and write.
        It stays on this phone.</p>
      <div class="row gap"><button class="btn primary" type="submit">Save</button>
        <button class="btn" type="button" data-act="test">Test connection</button></div>
      <pre id="test-out" class="small"></pre>
      ${s.token ? '<button class="btn small danger ghost" type="button" data-act="forget-token">Remove token</button>' : ''}
      <label class="check"><input type="checkbox" name="mock" ${s.mock ? 'checked' : ''}> Mock GitHub (testing only)</label>
    </div>

    <h3 class="section">Program</h3>
    <div class="card">
      <p class="small">Using: ${src}${p ? ` <span class="muted">(${esc(new Date(p.fetched).toLocaleString())})</span>` : ''}</p>
      ${gh ? '<p class="muted small">With a repo set up, the program always comes from the repo.</p>' : ''}
      <div class="row gap">
        ${gh ? '<button class="btn small" type="button" data-act="reload-program">Reload from GitHub</button>'
          : `<button class="btn small" type="button" data-act="import">Import program file…</button>
             <button class="btn small" type="button" data-act="sample">Use the sample program</button>`}
      </div>
    </div>

    <h3 class="section">Back up</h3>
    <div class="card">
      <p class="small muted">${n} finished session${n === 1 ? '' : 's'} on this phone.${gh ? ' They are also in your repo.' : ''}</p>
      <div class="row gap">
        <button class="btn small" type="button" data-act="export-json" ${n ? '' : 'disabled'}>Export JSON</button>
        <button class="btn small" type="button" data-act="export-csv" ${n ? '' : 'disabled'}>Export CSV</button>
      </div>
    </div>

    </form></main>`;
}

function saveSettingsForm() {
  const f = document.getElementById('settings');
  const d = new FormData(f);
  const t = (k, dflt = '') => (d.get(k) || dflt).trim();
  const before = store.settings();
  const s = {
    ...DEFAULT_SETTINGS,
    ...before,
    owner: t('owner').replace(/^@/, ''),
    repo: t('repo').replace(/\.git$/, ''),
    branch: t('branch', 'main') || 'main',
    programPath: t('programPath', DEFAULT_SETTINGS.programPath) || DEFAULT_SETTINGS.programPath,
    logDir: t('logDir', DEFAULT_SETTINGS.logDir) || DEFAULT_SETTINGS.logDir,
    token: t('token'),
    rest: Math.min(300, Math.max(15, Number(d.get('rest')) || 90)),
    restInPairs: d.get('restInPairs') === 'on',
    sound: d.get('sound') === 'on',
    wakeLock: d.get('wakeLock') === 'on',
    mock: d.get('mock') === 'on',
  };
  // "owner/repo" pasted into the owner box
  if (s.owner.includes('/') && !s.repo) [s.owner, s.repo] = s.owner.split('/', 2);
  store.saveSettings(s);
  const where = ['owner', 'repo', 'branch', 'programPath', 'token', 'mock'];
  if (where.some((k) => before[k] !== s[k])) noteAuthError(null);
}

// ---------- export and import ----------
function cleanLogs() {
  return store.logs().map((l) => JSON.parse(serialise(l)));
}

/** iOS share sheet when it can take files; a download otherwise. */
async function shareFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function pickFile() {
  let inp = document.getElementById('file-in');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file';
    inp.id = 'file-in';
    inp.accept = '.json,application/json';
    inp.hidden = true;
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      inp.value = '';
      if (!f) return;
      try {
        importProgram(await f.text(), f.name);
        store.saveOverride({});
        toast('Program imported');
        go('home');
      } catch (e) {
        alert(e.problems ? `This program file can't be used:\n\n• ${e.problems.slice(0, 8).join('\n• ')}` : e.message);
      }
    });
    document.body.appendChild(inp);
  }
  inp.click();
}

async function loadSample() {
  try {
    const res = await fetch('examples/program.sample.json');
    importProgram(await res.text(), 'the sample program');
    const p = store.program();
    store.saveProgram({ ...p, source: 'sample' });
    store.saveOverride({});
    toast('Sample program loaded');
    go('home');
  } catch (e) {
    toast(e.message);
  }
}

// ---------- events ----------
let toastTimer;
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 2200);
}

document.addEventListener('click', async (ev) => {
  unlockAudio();
  const el = ev.target.closest('[data-act],[data-start],[data-step],[data-rest],[data-goto],[data-rmseg]');
  if (!el) return;
  const cur = store.current();
  if (el.dataset.start) return startSession(el.dataset.start);
  if (el.dataset.goto != null) {
    cur.cursor = Number(el.dataset.goto);
    cur.draft = null;
    stopwatch = null;
    saveCur(cur);
    return go('set');
  }
  if (el.dataset.step) {
    const inp = el.parentElement.querySelector(`input[data-f="${el.dataset.step}"]`);
    inp.value = Math.max(0, (Number(inp.value) || 0) + Number(el.dataset.d));
    return saveDraft();
  }
  if (el.dataset.rest) {
    cur.rest.ends += Number(el.dataset.rest) * 1000;
    cur.rest.alerted = cur.rest.ends <= Date.now();
    saveCur(cur);
    return tick();
  }
  if (el.dataset.rmseg) {
    saveDraft();
    const c2 = store.current();
    c2.draft.segments.splice(Number(el.dataset.rmseg), 1);
    saveCur(c2);
    return renderSet();
  }
  switch (el.dataset.act) {
    case 'home': return go('home');
    case 'settings': return go('settings');
    case 'resume': {
      const n = firstTodo(cur, cur.cursor);
      if (n !== -1) { cur.cursor = n; cur.draft = null; saveCur(cur); }
      return go('set');
    }
    case 'overview': saveDraft(); return go('overview');
    case 'log': return logSet(false);
    case 'skip': return logSet(true);
    case 'back': {
      if (cur.cursor > 0) { cur.cursor -= 1; cur.draft = null; saveCur(cur); }
      stopwatch = null;
      return renderSet();
    }
    case 'drop': {
      saveDraft();
      const c2 = store.current();
      const segs = c2.draft.segments;
      const side = el.dataset.side || null;
      let at = segs.length - 1; // the last segment of this side
      if (side) while (at >= 0 && segs[at].side !== side) at--;
      const lastSeg = segs[at] || {};
      const step = c2.log.units === 'kg' ? 2 : 5;
      segs.splice(at + 1, 0, { ...(side ? { side } : {}), weight: lastSeg.weight ? Math.max(step, lastSeg.weight - step) : null, reps: 2 });
      saveCur(c2);
      return renderSet();
    }
    case 'desc': {
      const steps = stepsOf(cur);
      const { e } = steps[cur.cursor];
      const ex = cur.log.exercises[e];
      const pv = program() && program().versions[cur.log.version];
      const ps = pv && pv.sessions.find((s) => s.id === cur.log.session);
      const def = ps && ps.exercises.find((x) => x.id === ex.id);
      saveDraft();
      sheet = { title: def ? def.desc_title || def.name : ex.name, body: def && def.description ? def.description.charAt(0).toUpperCase() + def.description.slice(1) : 'No description in the program file.' };
      return renderSet();
    }
    case 'close-sheet':
      if (ev.target !== el) return; // taps inside the sheet don't close it
      sheet = null;
      return renderSet();
    case 'rest-done': cur.rest = null; saveCur(cur); return route();
    case 'sw-toggle': {
      saveDraft();
      const ex = cur.log.exercises[stepsOf(cur)[cur.cursor].e];
      if (!stopwatch) stopwatch = { start: null, acc: 0, target: ex.min, beeped: false };
      if (stopwatch.start) {
        stopwatch.acc += Date.now() - stopwatch.start;
        stopwatch.start = null;
      } else stopwatch.start = Date.now();
      return renderSet();
    }
    case 'sw-reset':
      saveDraft();
      stopwatch = null;
      return renderSet();
    case 'finish': return finish();
    case 'save-session': return saveSession();
    case 'note': {
      saveDraft();
      sheet = { kind: 'note', e: stepsOf(cur)[cur.cursor].e };
      renderSet();
      const t = document.getElementById('note-text');
      if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
      return;
    }
    case 'note-save': {
      const ex = cur.log.exercises[sheet.e];
      const v = document.getElementById('note-text').value.trim();
      if (v) ex.note = v; else delete ex.note;
      saveCur(cur);
      sheet = null;
      return renderSet();
    }
    case 'discard':
      if (!confirm('Discard this session? Nothing from it will be saved.')) return;
      store.saveCurrent(null);
      wake(false);
      return go('home');
    case 'upload': status = 'Uploading…'; renderHome(); return sync();
    case 'test': {
      saveSettingsForm();
      const out = document.getElementById('test-out');
      out.textContent = 'Testing…';
      out.className = 'small';
      try {
        out.textContent = await testConnection();
        out.className = 'small ok';
      } catch (e) {
        out.textContent = (e.message.startsWith('✓') ? '' : '✕ ') + e.message;
        out.className = 'small bad';
        noteAuthError(e);
      }
      return;
    }
    case 'reload-program':
      try {
        await refreshProgram();
        toast('Program reloaded');
      } catch (e) { toast(e.message); }
      return renderSettings();
    case 'export-json':
      return shareFile(`strength-sessions-${localISO()}.json`,
        JSON.stringify({ schema: 1, app: 'strength-tracker', exported: new Date().toISOString(), sessions: cleanLogs() }, null, 2) + '\n',
        'application/json');
    case 'export-csv':
      return shareFile(`strength-sessions-${localISO()}.csv`, logsToCSV(cleanLogs()), 'text/csv');
    case 'import': return pickFile();
    case 'sample': return loadSample();
    case 'forget-token': {
      const s = store.settings();
      s.token = '';
      store.saveSettings(s);
      toast('Token removed');
      return renderSettings();
    }
  }
});

document.addEventListener('submit', async (ev) => {
  if (ev.target.id !== 'settings') return;
  ev.preventDefault();
  saveSettingsForm();
  toast('Saved');
  await sync();
  go('home');
});

document.addEventListener('input', (ev) => {
  if (ev.target.matches('.seg input')) saveDraft();
  if (ev.target.id === 'log-notes') { // kept as you type, so leaving the screen loses nothing
    const cur = store.current();
    if (cur) { cur.log.notes = ev.target.value; saveCur(cur); }
  }
});
document.addEventListener('change', (ev) => {
  const sel = ev.target.closest('[data-ov]');
  if (!sel) return;
  const ov = store.override();
  const v = sel.value;
  if (sel.dataset.ov === 'week') ov.week = v ? Number(v) : undefined;
  else ov.version = v || undefined;
  store.saveOverride(ov.week || ov.version ? ov : {});
  renderHome();
});

// ---------- sync ----------
let syncing = false;
async function sync() {
  if (syncing) return;
  syncing = true;
  const msgs = [];
  try {
    if (!githubConfigured()) return;
    try {
      const changed = await refreshProgram();
      if (changed) msgs.push('Program updated.');
      noteAuthError(null);
    } catch (e) {
      if (e.kind === 'network') {
        status = pendingCount() ? 'Offline: saved on the phone, will upload when back online.' : 'Offline.';
        return;
      }
      if (e.kind === 'auth') {
        noteAuthError(e);
        return;
      }
      msgs.push(e.message);
    }
    const r = await uploadPending();
    if (r.uploaded) msgs.push(`Uploaded ${r.uploaded} session${r.uploaded > 1 ? 's' : ''} to GitHub.`);
    if (r.error) msgs.push(`Not uploaded: ${r.error}`);
    try { await pullLogs(); } catch { /* history pull is best effort */ }
  } finally {
    syncing = false;
    if (msgs.length) status = msgs.join(' ');
    const r = location.hash.replace(/^#\/?/, '') || 'home';
    if (r === 'home') renderHome();
  }
}
window.addEventListener('online', sync);

// ---------- boot ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (store.current()) wake(true);
route();
sync();
window.__st = { store, sync }; // for testing in the browser console
