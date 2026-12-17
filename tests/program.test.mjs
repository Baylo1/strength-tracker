// Program validation, the recovery rule, CSV export and the sample program.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateProgram, plannedSets, logsToCSV, newSession, resolveWeek, logPath, sortSessions, normaliseLog, setsSummary, setLabel } from '../js/plan.js';

const sample = JSON.parse(readFileSync(new URL('../examples/program.sample.json', import.meta.url), 'utf8'));

test('the sample program is valid and runs', () => {
  assert.deepEqual(validateProgram(sample), []);
  const info = resolveWeek(sample.plan, '2027-01-25'); // week 4: recovery, version A
  assert.deepEqual([info.week, info.version, info.recovery], [4, 'A', true]);
  const s = newSession(sample, 'upper', info);
  assert.equal(s.exercises.some((e) => e.finisher), false);
  assert.deepEqual(s.exercises.map((e) => e.planned_sets), [2, 2, 1, 1]);
  assert.equal(resolveWeek(sample.plan, '2027-02-01').version, 'B');
});

test('validation catches mistakes', () => {
  const bad = structuredClone(sample);
  bad.plan.start = '2027-01-05';
  bad.plan.versions.B = [5, 6, 7];
  bad.versions.A.sessions[0].exercises[0].type = 'kettlebell';
  bad.versions.A.sessions[0].exercises[1].pair = 'x';
  delete bad.versions.A.sessions[0].exercises[2].max;
  const errs = validateProgram(bad).join('\n');
  assert.match(errs, /Monday/);
  assert.match(errs, /week 8 must belong to exactly one version/);
  assert.match(errs, /type must be/);
  assert.match(errs, /pair must look like/);
  assert.match(errs, /min and max/);
  assert.deepEqual(validateProgram('nope'), ['Not a JSON object']);
});

test('recovery rule from the program', () => {
  assert.equal(plannedSets({ sets: 3 }, true, { set_factor: 0.5, rounding: 'down' }), 1);
  assert.equal(plannedSets({ sets: 4 }, true, { set_factor: 0.75, rounding: 'nearest' }), 3);
  assert.equal(plannedSets({ sets: 1, finisher: true }, true, { skip_finisher: false }), 1);
  assert.equal(plannedSets({ sets: 1 }, true, { set_factor: 0.1, rounding: 'down' }), 1);
});

test('log paths use the log folder', () => {
  const log = { date: '2027-01-04', session: 'upper' };
  assert.equal(logPath(log, 1, 'training/logs/'), 'training/logs/2027-01-04-upper.json');
  assert.equal(logPath(log, 1, ''), '2027-01-04-upper.json');
});

test('CSV has one row per segment and quotes commas', () => {
  const log = newSession(sample, 'upper', resolveWeek(sample.plan, '2027-01-04'), new Date('2027-01-04T18:00:00'));
  log.exercises[0].name = 'Press, floor';
  log.exercises[0].sets[0] = { set: 1, status: 'done', segments: [{ weight: 40, reps: 8 }, { weight: 30, reps: 3 }] };
  log.exercises[0].sets[1] = { set: 2, status: 'skipped', segments: [] };
  const rows = logsToCSV([log]).trim().split('\n');
  assert.equal(rows[0].split(',')[0], 'date');
  assert.match(rows[1], /^2027-01-04,upper,Upper body,A,1,no,1a,floor-press,"Press, floor",chest,weighted,,1,done,,1,40,8,,lb$/);
  assert.match(rows[2], /,1,done,,2,30,3,,lb$/);
  assert.match(rows[3], /,2,skipped,,,,,,lb$/);
});

test('sessions sort by weekday, others last in file order', () => {
  const order = sortSessions([{ id: 'a', day: 'Wed' }, { id: 'b', day: 'Fri' }, { id: 'c' }, { id: 'd', day: 'Thursday' }, { id: 'e', day: 'any' }, { id: 'f', day: 'mon' }])
    .map((s) => s.id).join('');
  assert.equal(order, 'fadbce');
});

test('per-side sets: old records read as equal sides; summaries and CSV show each side', () => {
  const log = { exercises: [{ id: 'row', type: 'weighted', per_side: 'arm', sets: [
    { set: 1, status: 'done', segments: [{ weight: 40, reps: 8 }] },
    { set: 2, status: 'skipped', segments: [] }] }] };
  normaliseLog(log);
  const ex = log.exercises[0];
  assert.deepEqual(ex.sets[0].segments, [{ side: 'right', weight: 40, reps: 8 }, { side: 'left', weight: 40, reps: 8 }]);
  normaliseLog(log); // idempotent
  assert.equal(ex.sets[0].segments.length, 2);
  assert.equal(setsSummary(ex), '40 × 8 each arm');
  assert.equal(setLabel(ex, ex.sets[0]), '40×8');
  ex.sets[1] = { set: 2, status: 'done', segments: [{ side: 'right', weight: 40, reps: 8 }, { side: 'left', weight: 40, reps: 6 }, { side: 'left', weight: 30, reps: 2 }] };
  assert.equal(setsSummary(ex), 'R 40 × 8, 8  ·  L 40 × 8 · 40 × 6 + 30 × 2');
  assert.equal(setLabel(ex, ex.sets[1]), 'R 40×8 L 40×6+30×2');
  const csv = logsToCSV([{ date: '2027-01-04', started: 'x', session: 's', units: 'lb', ...log }]).trim().split('\n');
  assert.equal(csv.length, 1 + 2 + 3);
  assert.match(csv[3], /,2,done,right,1,40,8,,lb$/);
  assert.match(csv[5], /,2,done,left,2,30,2,,lb$/);
  const timed = { id: 'plank', type: 'timed', per_side: 'side', sets: [{ status: 'done', segments: [{ side: 'right', seconds: 40 }, { side: 'left', seconds: 35 }] }] };
  assert.equal(setsSummary(timed), 'R 40 s  ·  L 35 s');
});
