import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, progress, course;
before(async () => {
  server = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom' });
  progress = await server.ssrLoadModule('/src/progress.ts');
  course = await server.ssrLoadModule('/src/course.ts');
});
after(async () => { await server?.close(); });

const now = new Date(2026, 11, 2, 12).getTime();
const day = 86_400_000;
const attempt = (state, id, correct = true, at = now, context = {}) =>
  progress.recordAttempt(state, id.slice(0, 3), course.getExercise(id), correct, context, at);

test('new state, saved drafts and validated versioned roundtrip', () => {
  const state = progress.newProgress();
  const map = new Map();
  globalThis.localStorage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
  assert.deepEqual(progress.loadProgress(), state);
  state.drafts['L01-E06'] = 'print(3)';
  state.notes.L01 = 'Змінна';
  attempt(state, 'L01-E06');
  assert.equal(progress.saveProgress(state), true);
  assert.deepEqual(progress.loadProgress(), state);
  assert.deepEqual(progress.parseBackup(progress.serialize(state)), state);
  delete globalThis.localStorage;
});

test('malformed backup, unknown activities and exercise IDs are rejected', () => {
  for (const data of ['not JSON','{}','{"version":3}', JSON.stringify({...progress.newProgress(), hints:{'L01-E99':1}}),
    JSON.stringify({...progress.newProgress(), current:{lesson:'L01',activity:'task:L02-E01'}})]) {
    assert.throws(() => progress.parseBackup(data), /резервної копії/);
  }
});

test('retention takes at least 24 hours, recall and an independent different application', () => {
  const state = progress.newProgress();
  const lesson = course.lessons[29];
  const [skill] = lesson.skills.map(row => row.id);
  attempt(state, 'L30-E02');
  attempt(state, 'L30-E03');
  attempt(state, 'L30-E04', true, now + day - 1);
  assert.equal(progress.mastery(state, skill, now + day - 1).level, 'applied');
  attempt(state, 'L30-E05', true, now + day, { hint: 1 });
  assert.equal(progress.mastery(state, skill, now + day).level, 'applied');
  attempt(state, 'L30-E06', true, now + day);
  assert.equal(progress.mastery(state, skill, now + day).level, 'mastered');
});

test('due reviews rotate distinct exercises and advance 1/3/7/14/30-day steps', () => {
  const state = progress.newProgress();
  const first = course.lessons[0];
  const start = first.tasks.find(task => task.format === 'code');
  const skill = start.skills[0];
  const related = [...first.tasks, ...first.variants].filter(task => task.skills.includes(skill) && ['code','recall'].includes(task.format));
  for (const exercise of related) attempt(state, exercise.id);
  assert.equal(state.reviews[skill].due, progress.localDate(now, 1));
  assert.equal(progress.reviewItems(state, first, now).some(task => task.skills.includes(skill)), false);
  let elapsed = 1;
  for (const next of [3,7,14,30]) {
    const previous = state.reviews[skill].avoid;
    const review = progress.reviewItems(state, first, now + elapsed * day).find(task => task.skills.includes(skill));
    assert.ok(review);
    assert.notEqual(review.id, previous);
    assert.equal(attempt(state, review.id, true, now + elapsed * day).first, false);
    elapsed += next;
    assert.equal(state.reviews[skill].due, progress.localDate(now, elapsed));
  }
});

test('revealed and failed attempts trigger different remediation, clean credit and prerequisites', () => {
  const state = progress.newProgress();
  const [first, second] = course.lessons;
  const exercise = course.getExercise('L01-E04');
  assert.equal(progress.lessonStatus(state, second).prerequisites, false);
  attempt(state, exercise.id, false);
  attempt(state, exercise.id, false);
  assert.equal(progress.remediation(first, exercise, state).length, 2);
  progress.markReveal(state, exercise, now);
  assert.equal(attempt(state, exercise.id).revealed, true);
  assert.equal(progress.lessonStatus(state, first).credited.includes(exercise.id), false);
  attempt(state, 'L01-R01');
  assert.equal(progress.lessonStatus(state, first).credited.includes(exercise.id), true);
  for (const id of first.checkpoint.filter(id => id !== exercise.id)) attempt(state, id);
  assert.equal(progress.lessonStatus(state, first).passed, true);
  assert.equal(progress.lessonStatus(state, second).prerequisites, true);
});
