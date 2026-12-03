import { msg } from './messages';
import { capstones } from '../capstones';
import { getExercise, lessons, levelNames } from '../course';
import type { Exercise } from '../model';
import { CAPSTONE, lessonStatus, mastery, reviewItems, type Progress } from '../progress';
import { action, el } from './dom';

type HomeActions = {
  resume(): void;
  playground(): void;
  reference(): void;
  review(exercise: Exercise): void;
};

export function renderHome(state: Progress, actions: HomeActions) {
  const passed = new Set(lessons.filter(lesson => lessonStatus(state, lesson).passed).map(lesson => lesson.id));
  const current = lessons.find(lesson => lesson.id === state.current.lesson);
  const latest = lessons.at(-1);
  const capstone = state.current.lesson === CAPSTONE
    ? capstones.find(option => option.id === state.current.activity) ?? capstones[0]
    : undefined;
  const currentExercise = getExercise(state.current.activity.split(':')[1] ?? '');
  const stageNames: Record<string, string> = {
    theory: msg('Пояснення'), practice: msg('Практика'), notes: msg('Нотатки'), checkpoint: msg('Підсумок'),
    review: msg('Повторення'), project: msg('Мініпроєкт'), diagnostic: msg('Коротка діагностика'),
  };
  const stage = currentExercise?.title ?? stageNames[state.current.activity];
  const learning = current ? msg('Рівень ') + String(current.level).padStart(2, '0') + ' · ' + levelNames[current.level - 1] : msg('Підсумкова робота');
  const nextTitle = capstone?.title ?? current?.title ?? msg('Перший урок');
  const fresh = !state.diagnostic && state.current.lesson === 'L01' &&
    state.current.activity === 'theory' && !state.attempts.length && !Object.keys(state.drafts).length &&
    !Object.keys(state.notes).length;
  const progress = el('progress', 'home-progress');
  progress.value = passed.size;
  progress.max = lessons.length;
  progress.setAttribute('aria-label', msg('Пройдені уроки'));
  const masthead = el('header', 'home-intro',
    el('p', 'eyebrow', msg('Курс Python українською')),
    el('h1', '', msg('Програмуй на Python')),
    el('p', 'standfirst', msg('Розбери приклад, напиши власний код і перевір, що можеш відтворити рішення.')));
  const active = el('section', 'resume-panel',
    el('div', 'resume-details', el('p', 'eyebrow', learning), el('h2', '', nextTitle),
      stage ? el('p', 'soft-note', stage) : null,
      action(fresh ? msg('Почати навчання') : msg('Продовжити навчання'), actions.resume, 'button primary')),
    el('div', 'home-course-progress', el('span', 'soft-note', msg('Пройдено уроків')),
      el('div', 'home-progress-number', el('strong', '', String(passed.size)), el('span', '', ' / ' + lessons.length)), progress));
  const path = el('section', 'home-section', el('h2', '', msg('Навчальний шлях')));
  const track = el('ol', 'learning-path');
  levelNames.forEach((title, index) => {
    const number = index + 1;
    const group = lessons.filter(lesson => lesson.level === number);
    const completed = group.filter(lesson => passed.has(lesson.id)).length;
    const row = el('li', 'path-step' + (current?.level === number ? ' path-active' : ''),
      el('span', 'path-index', String(number).padStart(2, '0')), el('span', 'path-name', title),
      el('span', 'path-progress', completed + '/' + group.length));
    if (current?.level === number) row.setAttribute('aria-current', 'step');
    track.append(row);
  });
  path.append(track);
  const pending = latest ? reviewItems(state, latest) : [];
  const weak = new Set(state.attempts.filter(attempt => !attempt.correct).flatMap(attempt => attempt.skills));
  const recommendations = lessons.flatMap(lesson => lesson.skills).filter(skill =>
    weak.has(skill.id) && mastery(state, skill.id).needsReview).slice(0, 5);
  const revision = el('section', 'home-section revision-panel', el('h2', '', msg('Повторення')));
  if (pending.length) {
    revision.append(el('p', 'soft-note', msg('Вправи на сьогодні · ') + pending.length),
      el('ul', 'review-list home-review', ...pending.map(exercise =>
        el('li', '', action(exercise.title, () => actions.review(exercise), 'link-button')))));
  } else {
    revision.append(el('p', 'soft-note', msg('На сьогодні немає запланованих вправ.')));
  }
  if (recommendations.length) {
    revision.append(el('h3', '', msg('Теми, які варто закріпити')),
      el('ul', 'recommendations', ...recommendations.map(skill => el('li', '', skill.label))));
  }
  const extras = el('div', 'home-tools', action(msg('Відкрити пісочницю'), actions.playground, 'button'),
    action(msg('Знайти в довіднику'), actions.reference, 'button'));
  return el('article', 'home lesson wide', masthead, active, el('div', 'home-columns', path, el('div', '', revision, extras)));
}
