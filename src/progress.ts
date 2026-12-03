import type { Exercise, Lesson } from './model';
import { getExercise, lessons } from './course';
import { capstones } from './capstones';

export const storageKey = 'pymaster.progress.v1';
export const CAPSTONE = 'capstone';
export type Attempt = {
  id: string; lessonId: string; skills: string[]; family: string; format: Exercise['format'];
  correct: boolean; first: boolean; hint: number; revealed: boolean; reference: boolean; at: number;
};
export type Review = { skill: string; due: string; interval: number; avoid: string; retry?: boolean };
export type CapstoneRecord = { score: number; essential: boolean; assisted: boolean; explanation: string; at: number };
export type Progress = {
  version: 1; current: { lesson: string; activity: string }; diagnostic: boolean;
  drafts: Record<string, string>; notes: Record<string, string>; pinned: string[];
  hints: Record<string, number>; revealed: string[]; consulted: string[]; attempts: Attempt[];
  reviews: Record<string, Review>; capstone: Record<string, CapstoneRecord>;
};
export type AttemptContext = { hint?: number; revealed?: boolean; reference?: boolean };
export type LessonStatus = { hits: number; credited: string[]; total: number; goal: number; coding: number; prerequisites: boolean; passed: boolean };
const intervals = [1, 3, 7, 14, 30];
const day = 86_400_000;

export function newProgress(): Progress {
  return { version: 1, current: { lesson: 'L01', activity: 'theory' }, diagnostic: false, drafts: {}, notes: {},
    pinned: [], hints: {}, revealed: [], consulted: [], attempts: [], reviews: {}, capstone: {} };
}

export function localDate(at: number, offset = 0): string {
  const date = new Date(at);
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
}

const writing = (attempt: Attempt) => attempt.format === 'code' || attempt.format === 'recall';
const clean = (attempt: Attempt) => attempt.correct && !attempt.hint && !attempt.revealed && !attempt.reference;
const unaided = (attempt: Attempt) => clean(attempt) && attempt.first;

export function recordAttempt(state: Progress, lessonId: string, exercise: Exercise, correct: boolean, context: AttemptContext = {}, at = Date.now()): Attempt {
  const id = exercise.id;
  const attempt: Attempt = {
    id, lessonId, skills: [...exercise.skills], family: exercise.family, format: exercise.format, correct,
    first: !state.attempts.some(previous => previous.id === id),
    hint: context.hint ?? state.hints[id] ?? 0, revealed: context.revealed ?? state.revealed.includes(id),
    reference: context.reference ?? state.consulted.includes(id), at,
  };
  state.attempts.push(attempt);
  for (const skill of exercise.skills) {
    const previous = state.reviews[skill];
    const due = localDate(at);
    if (!correct) {
      state.reviews[skill] = { skill, due, interval: previous?.interval ?? 0, avoid: id, retry: true };
    } else if (clean(attempt) && writing(attempt) && (!previous || (previous.due <= due && previous.avoid !== id))) {
      const interval = previous ? Math.min(previous.interval + Number(!previous.retry), intervals.length - 1) : 0;
      state.reviews[skill] = { skill, due: localDate(at, intervals[interval]), interval, avoid: id };
    }
  }
  return attempt;
}

export function markReveal(state: Progress, exercise: Exercise, at = Date.now()) {
  if (!state.revealed.includes(exercise.id)) state.revealed.push(exercise.id);
  for (const skill of exercise.skills) {
    state.reviews[skill] = { skill, due: localDate(at), interval: state.reviews[skill]?.interval ?? 0, avoid: exercise.id, retry: true };
  }
}

export function mastery(state: Progress, skill: string, at = Date.now()) {
  const attempts = state.attempts.filter(attempt => attempt.skills.includes(skill));
  const independent = attempts.filter(unaided);
  const applications = independent.filter(attempt => attempt.format === 'code');
  const recalled = independent.some(attempt => attempt.format === 'recall');
  const retained = applications.some(later => applications.some(earlier => earlier.id !== later.id && later.at - earlier.at >= day));
  const lastFailure = attempts.findLast(attempt => !attempt.correct);
  const remediated = lastFailure && attempts.some(attempt => writing(attempt) && clean(attempt) && attempt.at >= lastFailure.at && attempt.id !== lastFailure.id);
  const review = state.reviews[skill];
  const level = recalled && new Set(applications.map(attempt => attempt.id)).size >= 2 && retained ? 'mastered' :
    retained ? 'retained' : applications.length ? 'applied' : recalled ? 'recalled' : independent.length ? 'recognized' : 'new';
  return { level, applied: applications.length > 0, needsReview: Boolean((lastFailure && !remediated) || (review && review.due <= localDate(at))) };
}

function cleanPass(state: Progress, id: string) {
  return state.attempts.some(attempt => attempt.id === id && attempt.correct && !attempt.hint && !attempt.revealed && !attempt.reference);
}

export function lessonStatus(state: Progress, lesson: Lesson): LessonStatus {
  const independent = new Set(lesson.checkpoint.filter(id => cleanPass(state, id)));
  const alternates = [...lesson.variants, ...lesson.tasks.filter(task => !lesson.checkpoint.includes(task.id))];
  for (const original of lesson.tasks.filter(task => lesson.checkpoint.includes(task.id) && !independent.has(task.id))) {
    const matching = alternates.filter(candidate => candidate.format === original.format &&
      candidate.skills.every(skill => original.skills.includes(skill)) && original.skills.every(skill => candidate.skills.includes(skill)) &&
      cleanPass(state, candidate.id) && !independent.has(candidate.id));
    const variant = matching.find(candidate => candidate.family === original.family) ??
      (state.revealed.includes(original.id) || state.hints[original.id] || state.consulted.includes(original.id) ? matching[0] : undefined);
    if (variant) {
      independent.add(original.id);
      independent.add(variant.id);
    }
  }
  const hits = lesson.checkpoint.filter(id => independent.has(id));
  const coding = hits.filter(id => getExercise(id)?.format === 'code').length;
  const prerequisites = lesson.prerequisites.every(id => {
    const earlier = lessons.find(x => x.id === id);
    return Boolean(earlier && lessonStatus(state, earlier).passed);
  });
  const goal = Math.ceil(lesson.checkpoint.length * .8);
  return { hits: hits.length, credited: hits, total: lesson.checkpoint.length, goal, coding, prerequisites, passed: lesson.checkpoint.length > 0 && hits.length >= goal && coding >= 2 && prerequisites };
}

export function reviewItems(state: Progress, lesson: Lesson, at = Date.now()): Exercise[] {
  const eligible = lessons.filter(row => row.id <= lesson.id && lessonStatus(state, row).prerequisites);
  const output = new Map<string, Exercise>();
  const tried = new Set(state.attempts.map(attempt => attempt.id));
  for (const review of Object.values(state.reviews)) {
    if (review.due > localDate(at)) continue;
    const candidates = eligible.flatMap(row => [...row.variants, ...row.tasks]).filter(task =>
      task.skills.includes(review.skill) && task.id !== review.avoid && (task.format === 'code' || task.format === 'recall') && !state.revealed.includes(task.id));
    const fresh = (task: Exercise) => !tried.has(task.id) && !state.hints[task.id] && !state.consulted.includes(task.id);
    const picked = candidates.find(task => task.format === 'code' && fresh(task)) ?? candidates.find(fresh) ??
      candidates.find(task => !state.hints[task.id] && !state.consulted.includes(task.id)) ?? candidates[0];
    if (picked) output.set(picked.id, picked);
  }
  return [...output.values()];
}

export function remediation(lesson: Lesson, exercise: Exercise, state: Progress): Exercise[] {
  const tried = new Set(state.attempts.map(attempt => attempt.id));
  return [...lesson.variants, ...lesson.tasks].filter(task => task.id !== exercise.id &&
    task.skills.some(skill => exercise.skills.includes(skill)) && !state.revealed.includes(task.id))
    .sort((a, b) => Number(tried.has(a.id)) - Number(tried.has(b.id)) ||
      Number(b.family === exercise.family) - Number(a.family === exercise.family) ||
      Number(b.format === exercise.format) - Number(a.format === exercise.format)).slice(0, 2);
}

export function serialize(state: Progress): string {
  return JSON.stringify(state, null, 2);
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const stringMap = (value: unknown): value is Record<string, string> => record(value) && Object.values(value).every(item => typeof item === 'string');
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const level = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4;
const exerciseId = (value: unknown): value is string => typeof value === 'string' && Boolean(getExercise(value));
const lessonId = (value: unknown): value is string => typeof value === 'string' && lessons.some(lesson => lesson.id === value);
const validKeys = (value: Record<string, unknown>) => !Object.keys(value).some(key => ['__proto__', 'prototype', 'constructor'].includes(key));
const capstoneIds = new Set(capstones.map(item => item.id));

function validActivity(lesson: string, activity: string): boolean {
  if (lesson === CAPSTONE) return capstoneIds.has(activity);
  if (['theory', 'practice', 'notes', 'checkpoint', 'review'].includes(activity)) return true;
  if (activity === 'diagnostic') return lesson === 'L01';
  if (activity === 'project') return lessons.some(row => row.id === lesson && row.project);
  const [mode, id, extra] = activity.split(':');
  return extra === undefined && ['task','check','review'].includes(mode) && exerciseId(id) &&
    (mode === 'review' ? id.slice(0, 3) <= lesson : id.startsWith(lesson + '-'));
}

export function parseBackup(text: string): Progress {
  const invalid = (): never => { throw new Error('Файл резервної копії пошкоджений або має непідтримувану версію.'); };
  if (text.length > 8_000_000) return invalid();
  let value: unknown;
  try { value = JSON.parse(text); } catch { return invalid(); }
  if (!record(value) || value.version !== 1 || typeof value.diagnostic !== 'boolean' ||
      !record(value.current) || !(value.current.lesson === CAPSTONE || lessonId(value.current.lesson)) || typeof value.current.activity !== 'string' ||
      !stringMap(value.drafts) || !stringMap(value.notes) || !strings(value.pinned) || !strings(value.revealed) || !strings(value.consulted) ||
      !record(value.hints) || !Object.entries(value.hints).every(([key, hint]) => exerciseId(key) && level(hint)) ||
      !Array.isArray(value.attempts) || !record(value.reviews) || !record(value.capstone)) return invalid();
  for (const map of [value.current, value.drafts, value.notes, value.hints, value.reviews, value.capstone]) if (!record(map) || !validKeys(map)) return invalid();
  if (!validActivity(value.current.lesson, value.current.activity) || !Object.keys(value.notes).every(lessonId) ||
      !Object.keys(value.capstone).every(id => capstoneIds.has(id))) return invalid();
  if (!value.revealed.every(exerciseId) || !value.consulted.every(exerciseId)) return invalid();
  const formats = ['prediction', 'recall', 'code', 'choice', 'order', 'trace'];
  if (!value.attempts.every(a => {
    if (!record(a) || !exerciseId(a.id) || !lessonId(a.lessonId) || !a.id.startsWith(a.lessonId + '-')) return false;
    const model = getExercise(a.id)!;
    return strings(a.skills) && a.skills.length === model.skills.length && a.skills.every((skill, i) => skill === model.skills[i]) &&
      a.family === model.family && typeof a.format === 'string' && formats.includes(a.format) && a.format === model.format &&
      typeof a.correct === 'boolean' && typeof a.first === 'boolean' && level(a.hint) && typeof a.revealed === 'boolean' &&
      typeof a.reference === 'boolean' && finite(a.at);
  })) return invalid();
  if (!Object.entries(value.reviews).every(([key, r]) => record(r) && key === r.skill && typeof r.due === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.due) && level(r.interval) && exerciseId(r.avoid) && (r.retry === undefined || typeof r.retry === 'boolean'))) return invalid();
  if (!Object.values(value.capstone).every(c => record(c) && typeof c.score === 'number' && c.score >= 0 && c.score <= 100 &&
      typeof c.essential === 'boolean' && typeof c.assisted === 'boolean' && typeof c.explanation === 'string' && finite(c.at))) return invalid();
  return value as unknown as Progress;
}

export function loadProgress(): Progress {
  try {
    const data = localStorage.getItem(storageKey);
    return data ? parseBackup(data) : newProgress();
  } catch {
    return newProgress();
  }
}

export function saveProgress(state: Progress): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
