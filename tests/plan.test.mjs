// node --test tests/  (uses a small synthetic program; no personal data in this repo)
import test from 'node:test';
import assert from 'node:assert/strict';
import { rawWeek, resolveWeek, plannedSets, buildSteps, newSession, setsSummary, lastFor, logPath, lastNotes } from '../js/plan.js';

const plan = { start: '2027-01-04', weeks: 13, versions: { A: [1, 2, 3, 7, 8, 9, 13], B: [4, 5, 6, 10, 11, 12] }, recovery_weeks: [3, 6, 9, 12] };
const ex = (id, pair, sets, extra = {}) => ({ id, pair, name: id, sets, min: 8, max: 10, type: 'weighted', muscle: 'x', ...extra });
const program = { plan, units: 'lb', versions: {
  A: { sessions: [{ id: 's', name: 'S', exercises: [ex('a', '1a', 3), ex('b', '1b', 3), ex('c', '2', 2), ex('f', '3', 1, { finisher: true, type: 'bodyweight', target: 'near failure' })] }] },
  B: { sessions: [] } } };

test('weeks from dates', () => {
  assert.equal(rawWeek(plan, '2027-01-04'), 1);
  assert.equal(rawWeek(plan, '2027-01-10'), 1);
  assert.equal(rawWeek(plan, '2027-01-11'), 2);
  assert.equal(rawWeek(plan, '2027-01-03'), 0);
  assert.equal(rawWeek(plan, '2027-04-04'), 13);
  assert.deepEqual(resolveWeek(plan, '2027-01-25'), { raw: 4, week: 4, version: 'B', recovery: false, outside: false, overridden: false });
  assert.equal(resolveWeek(plan, '2027-02-08').recovery, true); // week 6
  assert.equal(resolveWeek(plan, '2027-03-29').version, 'A'); // week 13
  assert.equal(resolveWeek(plan, '2027-01-02').week, 1);
  assert.equal(resolveWeek(plan, '2027-01-02', { week: 5 }).version, 'B');
  assert.equal(resolveWeek(plan, '2027-01-02', { version: 'B' }).week, 1);
});

test('recovery halves sets and drops finisher', () => {
  assert.equal(plannedSets({ sets: 3 }, true), 2);
  assert.equal(plannedSets({ sets: 2 }, true), 1);
  assert.equal(plannedSets({ sets: 1, finisher: true }, true), 0);
  assert.equal(plannedSets({ sets: 3 }, false), 3);
});

test('pair order', () => {
  const s = newSession(program, 's', { version: 'A', week: 1, recovery: false });
  const order = buildSteps(s.exercises).map(({ e, s: k }) => `${s.exercises[e].pair}/${k + 1}`);
  assert.deepEqual(order, ['1a/1', '1b/1', '1a/2', '1b/2', '1a/3', '1b/3', '2/1', '2/2', '3/1']);
  const r = newSession(program, 's', { version: 'A', week: 3, recovery: true });
  assert.equal(r.exercises.length, 3);
  assert.equal(buildSteps(r.exercises).length, 5);
});

test('summaries and last', () => {
  const e = { type: 'weighted', sets: [
    { status: 'done', segments: [{ weight: 40, reps: 8 }] }, { status: 'done', segments: [{ weight: 40, reps: 8 }] },
    { status: 'done', segments: [{ weight: 40, reps: 7 }] }] };
  assert.equal(setsSummary(e), '40 × 8, 8, 7');
  e.sets[2].segments = [{ weight: 40, reps: 5 }, { weight: 30, reps: 3 }];
  assert.equal(setsSummary(e), '40 × 8, 8 · 40 × 5 + 30 × 3');
  const logs = [
    { id: '1', date: '2027-01-06', finished: 'x1', exercises: [{ id: 'a', ...e }] },
    { id: '2', date: '2027-01-13', finished: 'x2', exercises: [{ id: 'a', ...e }] },
    { id: '3', date: '2027-01-20', finished: null, exercises: [{ id: 'a', ...e }] }];
  assert.equal(lastFor(logs, 'a').log.id, '2');
  assert.equal(lastFor(logs, 'a', '2').log.id, '1');
  assert.equal(logPath({ date: '2027-01-06', session: 'upper' }), 'strength/log/2027-01-06-upper.json');
  assert.equal(logPath({ date: '2027-01-06', session: 'upper' }, 2), 'strength/log/2027-01-06-upper-2.json');
});

test('notes come from the previous session of the same kind only', () => {
  const log = (id, session, date, extra = {}, exNote) => ({ id, session, date, finished: date + 'T11:00:00Z', version: 'A',
    exercises: [{ id: 'a', name: 'A move', sets: [], ...(exNote ? { note: exNote } : {}) }, { id: 'b', name: 'B move', sets: [] }], ...extra });
  const logs = [
    log('1', 's', '2027-01-04', { notes: 'old note' }),
    log('2', 's', '2027-01-11', { notes: '  Go easier on lunges.  ' }, 'Cut set 3 short'),
    log('3', 'other', '2027-01-12', { notes: 'other session' }),
    log('4', 's', '2027-01-18', { finished: null, notes: 'in progress' }),
  ];
  const n = lastNotes(logs, 's', '4');
  assert.equal(n.log.id, '2');
  assert.equal(n.notes, 'Go easier on lunges.');
  assert.deepEqual(n.exercises, [{ id: 'a', name: 'A move', note: 'Cut set 3 short' }]);
  // the previous session left no notes: nothing older is carried forward
  assert.equal(lastNotes([...logs, log('5', 's', '2027-01-15')], 's'), null);
  assert.equal(lastNotes(logs, 'none'), null);
});
