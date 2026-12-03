import { msg, type Message } from './messages';
import { capstones } from '../capstones';
import { courseOutline, getExercise, getSolution, lessons, levelNames } from '../course';
import { language, setLanguage, type Language } from '../i18n';
import type { Exercise, Lesson, Reference } from '../model';
import {
  CAPSTONE, lessonStatus, loadProgress, markReveal, mastery, newProgress, parseBackup, recordAttempt,
  remediation, reviewItems, saveProgress, serialize, type Progress,
} from '../progress';
import type { RunResult } from '../runtime-contract';
import { caseFeedback, packagesFor, pythonGrade, workbench, type BenchOptions } from './bench';
import { action, download, el, inline, inputLabel, pythonBlock, pythonInline, textarea, textBlock } from './dom';
import { renderHome } from './home';
import { workspace } from './workspace';
import './styles.css';

type View = 'home' | 'learning' | 'playground';
type AnswerStatus = {
  pass: boolean; graded: boolean; assistance?: 'solution' | 'reference'; result?: RunResult;
};

const typeNames: Record<Exercise['format'], Message> = {
  prediction: 'Передбачення виводу', recall: 'Відтворення з пам’яті', code: 'Написання коду',
  choice: 'Вибір конструкції', order: 'Порядок кроків', trace: 'Трасування',
};

const masteryNames: Record<string, Message> = {
  new: 'Ще без перевірки', recognized: 'Розпізнаєш', recalled: 'Відтворюєш',
  applied: 'Застосовуєш', retained: 'Збереглося в пам’яті', mastered: 'Опановано',
};

const stages = [
  ['theory', 'Пояснення'], ['practice', 'Практика'], ['notes', 'Нотатки'], ['checkpoint', 'Підсумок'],
] as const;
const hintNames = ['Перефразування', 'Алгоритм', 'Потрібні поняття', 'Каркас'] as const;
const two = (value: number) => String(value).padStart(2, '0');
const activityTask = (activity: string) => activity.match(/(?:^|:)(L\d{2}-[ER]\d{2})$/u)?.[1];
const unit = (id: string) => id.slice(0, 3);
const normalizeTrace = (text: string) => text.replace(/\r\n?/g, '\n').trim();
const listText = (items: string[], ordered = false) => el(ordered ? 'ol' : 'ul', 'plain-list', ...items.map(item => el('li', '', inline(item))));
const searchStopWords = new Set(['a', 'an', 'the', 'to', 'of', 'over', 'in', 'for', 'and', 'how', 'into']);

const diagrams: Record<string, { tokens: Message[]; caption: Message }> = {
  L11: { tokens: ['[0] → «чай»', '[1] → «кава»', '[2] → «какао»'], caption: 'Перший елемент має індекс 0. Вираз items[1] дістає другий елемент.' },
  L12: { tokens: ['queue → [«чай»]', 'queue.append(«кава»)', 'queue → [«чай», «кава»]'], caption: 'append додає елемент до того самого списку. Ім’я queue далі посилається на нього.' },
  L17: { tokens: ['до циклу: total = 0', 'крок 1: total = 2', 'крок 2: total = 5'], caption: 'Накопичувач total пам’ятає суму попередніх ітерацій.' },
  L21: { tokens: ['ключ: «чай»', 'значення: 3', 'stock[«чай»] → 3'], caption: 'Словник зберігає пари «ключ — значення». Значення дістаємо за ключем.' },
};

class CourseApp {
  private state: Progress = loadProgress();
  private rail = el('nav', 'rail');
  private main = el('main', 'main');
  private layout = el('div', 'layout', this.rail, this.main);
  private storageMessage = el('div', 'storage-message callout error');
  private expanded = new Set<number>(workspace.state.expandedLevels);
  private benches: ReturnType<typeof workbench>[] = [];
  private answerStatus = new Map<string, AnswerStatus>();
  private capstoneRuns = new Map<string, RunResult['status']>();
  private diagnosticScore?: number;
  private openSolution?: string;
  private railToggle: HTMLButtonElement;
  private pages = new Map<View, HTMLButtonElement>();
  private compact = window.matchMedia('(max-width: 820px)');
  private mobileRailOpen = false;
  private restoringScroll = false;
  private restoreFrame = 0;
  private saveScrollTimer = 0;
  private visibleRoute = '';

  constructor(private target: HTMLElement) {
    this.main.id = 'lesson-main';
    this.main.tabIndex = -1;
    this.rail.id = 'course-rail';
    this.rail.setAttribute('aria-label', msg('Зміст курсу'));
    this.storageMessage.setAttribute('role', 'status');
    this.storageMessage.hidden = true;
    history.scrollRestoration = 'manual';
    const skip = el('a', 'skip', msg('До вмісту'));
    skip.href = '#lesson-main';
    const mark = el('span', 'brand-mark', 'Py');
    mark.setAttribute('aria-hidden', 'true');
    const wordmark = el('div', 'brand', mark, el('span', 'brand-name', 'PyMaster'));
    this.railToggle = action(msg('Зміст'), () => this.toggleRail(this.rail.hidden), 'rail-toggle');
    this.railToggle.setAttribute('aria-controls', this.rail.id);
    const navigation = el('nav', 'top-nav');
    navigation.setAttribute('aria-label', msg('Головне меню'));
    this.pages.set('home', action(msg('Головна'), () => this.openView('home'), 'top-link'));
    this.pages.set('learning', action(msg('Навчання'), () => this.openView('learning'), 'top-link'));
    this.pages.set('playground', action(msg('Пісочниця'), () => this.openView('playground'), 'top-link'));
    const reference = action(msg('Довідник'), () => this.showReference(), 'top-link');
    const settings = action(msg('Налаштування'), () => this.showSettings(), 'top-link');
    navigation.append(this.pages.get('home')!, this.pages.get('learning')!, reference, this.pages.get('playground')!, settings);
    const ukrainian = action('UA', () => setLanguage('uk'), 'language-option');
    const english = action('EN', () => setLanguage('en'), 'language-option');
    const languageSwitch = el('div', 'language-switch', ukrainian, english);
    languageSwitch.setAttribute('role', 'group');
    const updateLanguage = () => {
      document.documentElement.lang = language();
      this.rail.setAttribute('aria-label', msg('Зміст курсу'));
      navigation.setAttribute('aria-label', msg('Головне меню'));
      languageSwitch.setAttribute('aria-label', msg('Мова'));
      ukrainian.setAttribute('aria-label', msg('Перемкнути на українську'));
      english.setAttribute('aria-label', msg('Перемкнути на англійську'));
      ukrainian.setAttribute('aria-pressed', String(language() === 'uk'));
      english.setAttribute('aria-pressed', String(language() === 'en'));
      skip.textContent = msg('До вмісту');
      this.railToggle.textContent = msg('Зміст');
      this.pages.get('home')!.textContent = msg('Головна');
      this.pages.get('learning')!.textContent = msg('Навчання');
      this.pages.get('playground')!.textContent = msg('Пісочниця');
      reference.textContent = msg('Довідник');
      settings.textContent = msg('Налаштування');
      if (!this.storageMessage.hidden) this.storageMessage.textContent = msg('Зміни збережено лише до закриття сторінки. Спробуй експортувати резервну копію через меню.');
    };
    const tools = el('div', 'header-tools', this.railToggle, languageSwitch);
    const header = el('header', 'header', wordmark, navigation, tools);
    this.target.replaceChildren(skip, header, this.layout, this.storageMessage);
    updateLanguage();
    window.addEventListener('pymaster:language', () => {
      this.rememberScroll();
      updateLanguage();
      this.render(false, false);
    });
    this.compact.addEventListener('change', () => {
      this.mobileRailOpen = false;
      this.syncRail();
    });
    this.rail.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.compact.matches && this.mobileRailOpen) {
        this.toggleRail(false);
        this.railToggle.focus();
      }
    });
    window.addEventListener('scroll', () => this.queueScroll(), { passive: true });
    this.rail.addEventListener('scroll', () => this.queueScroll(), { passive: true });
    window.addEventListener('pagehide', () => this.rememberScroll());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.rememberScroll();
    });
    this.render();
  }

  private save() {
    this.storageMessage.hidden = saveProgress(this.state);
    if (!this.storageMessage.hidden) this.storageMessage.textContent = msg('Зміни збережено лише до закриття сторінки. Спробуй експортувати резервну копію через меню.');
  }

  private saveDraft(key: string, value: string) {
    this.state.drafts[key] = value;
    this.save();
  }

  private toggleRail(open: boolean) {
    if (!open && !this.rail.hidden) workspace.setScroll('rail', this.rail.scrollTop);
    if (this.compact.matches) this.mobileRailOpen = open;
    else workspace.update({ sidebarCollapsed: !open });
    this.syncRail();
    if (open) {
      this.rail.scrollTop = workspace.state.scrolls.rail ?? 0;
      this.revealLesson();
      this.rail.querySelector<HTMLElement>('[aria-current=page], summary')?.focus({ preventScroll: true });
    }
  }

  private syncRail() {
    const learning = workspace.state.view === 'learning';
    const open = learning && (this.compact.matches ? this.mobileRailOpen : !workspace.state.sidebarCollapsed);
    this.rail.hidden = !open;
    this.main.inert = this.compact.matches && open;
    this.railToggle.hidden = !learning;
    this.rail.classList.toggle('mobile-open', open && this.compact.matches);
    this.layout.classList.toggle('rail-visible', open && !this.compact.matches);
    this.railToggle.setAttribute('aria-expanded', String(open));
    this.railToggle.title = open ? msg('Згорнути зміст курсу') : msg('Розгорнути зміст курсу');
  }

  private routeKey() {
    const view = workspace.state.view;
    return view === 'learning' ? 'lesson:' + this.state.current.lesson + ':' + this.state.current.activity : view;
  }

  private queueScroll() {
    if (this.restoringScroll) return;
    window.clearTimeout(this.saveScrollTimer);
    this.saveScrollTimer = window.setTimeout(() => this.rememberScroll(), 140);
  }

  private rememberScroll() {
    window.clearTimeout(this.saveScrollTimer);
    if (this.restoringScroll || !this.visibleRoute) return;
    workspace.setScroll(this.visibleRoute, window.scrollY);
    if (!this.rail.hidden) workspace.setScroll('rail', this.rail.scrollTop);
  }

  private revealLesson() {
    const active = this.rail.querySelector<HTMLElement>('[aria-current=page]');
    if (!active || this.rail.hidden) return;
    const item = active.getBoundingClientRect();
    const scroller = this.rail.getBoundingClientRect();
    if (item.top < scroller.top + 6) this.rail.scrollTop += item.top - scroller.top - 12;
    if (item.bottom > scroller.bottom - 6) this.rail.scrollTop += item.bottom - scroller.bottom + 12;
  }

  private openView(view: View) {
    if (view === workspace.state.view) return;
    this.rememberScroll();
    this.openSolution = undefined;
    workspace.update({ view });
    this.mobileRailOpen = false;
    this.render(true);
  }

  private move(lessonId: string, activity = 'theory') {
    this.rememberScroll();
    this.openSolution = undefined;
    const changedLesson = lessonId !== this.state.current.lesson;
    this.state.current = { lesson: lessonId, activity };
    if (activityTask(activity)) this.state.drafts[lessonId + '/last-exercise'] = activity;
    this.save();
    this.mobileRailOpen = false;
    if (workspace.state.view !== 'learning') workspace.update({ view: 'learning' });
    this.render(true, changedLesson);
  }

  private lesson(): Lesson | undefined {
    return lessons.find(item => item.id === this.state.current.lesson);
  }

  private render(focus = false, reveal = true) {
    this.restoringScroll = true;
    window.clearTimeout(this.saveScrollTimer);
    window.cancelAnimationFrame(this.restoreFrame);
    for (const bench of this.benches) bench.destroy();
    this.benches = [];
    const next = workspace.state.view;
    const route = this.routeKey();
    this.visibleRoute = route;
    for (const [id, control] of this.pages) {
      if (id === next) control.setAttribute('aria-current', 'page');
      else control.removeAttribute('aria-current');
    }
    const outline = courseOutline.find(item => item.id === this.state.current.lesson);
    const lesson = this.lesson();
    this.syncRail();
    let view: HTMLElement;
    if (next === 'home') view = renderHome(this.state, {
      resume: () => this.openView('learning'),
      playground: () => this.openView('playground'),
      reference: () => this.showReference(),
      review: exercise => {
        const owner = lessons.find(item => item.id === unit(exercise.id));
        if (owner) this.openTask(lesson && lesson.id >= owner.id ? lesson : owner, exercise, 'review');
      },
    });
    else if (next === 'playground') view = this.renderPlayground();
    else {
      if (reveal && outline && !this.expanded.has(outline.level)) this.setLevel(outline.level, true);
      this.renderRail();
      if (this.state.current.lesson === CAPSTONE) view = this.renderCapstone();
      else if (lesson) view = this.renderLesson(lesson);
      else if (outline) view = this.renderOutline(outline);
      else view = el('article', 'lesson', el('h1', '', msg('Уроки PyMaster')), action(msg('До першого уроку'), () => this.move('L01'), 'button primary'));
    }
    this.main.replaceChildren(view);
    if (focus) {
      const heading = this.main.querySelector<HTMLElement>('h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    }
    const top = workspace.state.scrolls[route] ?? 0;
    window.scrollTo(0, top);
    this.restoreFrame = window.requestAnimationFrame(() => {
      window.scrollTo(0, top);
      if (next === 'learning' && !this.rail.hidden) {
        this.rail.scrollTop = workspace.state.scrolls.rail ?? 0;
        if (reveal) this.revealLesson();
      }
      this.restoreFrame = window.requestAnimationFrame(() => { this.restoringScroll = false; });
    });
  }

  private setLevel(level: number, open: boolean) {
    if (open === this.expanded.has(level)) return;
    if (open) this.expanded.add(level);
    else this.expanded.delete(level);
    workspace.update({ expandedLevels: [...this.expanded] });
  }

  private renderRail() {
    const previousScroll = this.rail.scrollTop;
    const done = new Set(lessons.filter(lesson => lessonStatus(this.state, lesson).passed).map(lesson => lesson.id));
    const progress = el('progress', 'progress-line');
    progress.max = courseOutline.length;
    progress.value = done.size;
    progress.setAttribute('aria-label', msg('Пройдені уроки'));
    const current = this.lesson();
    const due = current ? reviewItems(this.state, current) : [];
    this.rail.replaceChildren(
      el('h2', 'rail-heading', msg('Зміст курсу')),
      el('div', 'rail-progress', el('small', '', msg('Пройдено ') + done.size + msg(' із ') + courseOutline.length), progress),
      ...(current && due.length ? [el('div', 'rail-review', action(msg('Повторення · ') + due.length, () => this.move(current.id, 'review'), 'link-button'))] : []),
      el('hr', 'rail-rule'),
    );
    for (const [index, levelName] of levelNames.entries()) {
      const level = index + 1;
      const chapter = el('details', 'chapter', el('summary', '', el('span', 'chapter-number', two(level)), levelName));
      chapter.open = this.expanded.has(level);
      chapter.addEventListener('toggle', () => {
        if (chapter.isConnected) this.setLevel(level, chapter.open);
      });
      const list = el('ul', 'chapter-lessons');
      for (const model of courseOutline.filter(item => item.level === level)) {
        const link = action('', () => this.move(model.id), 'chapter-link');
        link.append(el('span', 'lesson-number', model.id.slice(1)), el('span', '', model.title));
        if (done.has(model.id)) {
          const tick = el('span', 'lesson-tick', '✓');
          tick.setAttribute('aria-label', msg('Урок пройдено'));
          link.append(tick);
        }
        if (model.id === this.state.current.lesson) link.setAttribute('aria-current', 'page');
        list.append(el('li', '', link));
      }
      chapter.append(list);
      this.rail.append(chapter);
    }
    const project = action(msg('Підсумковий проєкт'), () => this.move(CAPSTONE, capstones[0]?.id ?? ''), 'chapter-link capstone-link');
    if (this.state.current.lesson === CAPSTONE) project.setAttribute('aria-current', 'page');
    this.rail.append(el('hr', 'rail-rule'), project);
    this.rail.scrollTop = previousScroll;
  }

  private renderOutline(outline: typeof courseOutline[number]) {
    return el('article', 'lesson', el('span', 'eyebrow', msg('Рівень ') + two(outline.level) + msg(' / Урок ') + outline.id.slice(1)),
      el('h1', '', outline.title), el('h2', '', msg('Теми уроку')), el('p', 'standfirst', outline.concepts),
      el('div', 'lesson-footer', action(msg('До першого уроку'), () => this.move('L01'), 'button')));
  }

  private renderLesson(lesson: Lesson): HTMLElement {
    const activity = this.state.current.activity;
    const taskId = activityTask(activity);
    const selected = taskId && getExercise(taskId);
    const task = selected || (activity === 'practice' ? lesson.tasks[0] : undefined);
    const status = lessonStatus(this.state, lesson);
    const study = el('article', 'lesson' + (task || activity === 'project' ? ' wide' : ''));
    const head = el('div', 'lesson-masthead',
      el('span', 'eyebrow', msg('Рівень ') + two(lesson.level) + msg(' / Урок ') + lesson.id.slice(1)),
      el('h1', '', lesson.title),
      el('p', 'standfirst', levelNames[lesson.level - 1]),
      el('div', 'masthead-meta', el('span', '', lesson.duration + msg(' хв')),
        el('span', 'status-word' + (status.passed ? ' status-complete' : ''), status.passed ? msg('Урок пройдено') : status.prerequisites ? msg('Відкрито для практики') : msg('Попередній перегляд')),
        lesson.extension ? el('span', '', msg('Практичне доповнення до курсу Kaggle')) : null));
    study.append(head, this.renderStages(lesson, Boolean(task)));
    if (!status.prerequisites) study.append(el('div', 'callout warning', el('p', '', msg('Можеш читати й запускати код. Результати практики ввійдуть до поступу після проходження попередніх уроків.')),
      el('div', 'inline-actions', ...lesson.prerequisites.map(prerequisite => action(msg('Урок ') + prerequisite.slice(1), () => this.move(prerequisite), 'button compact')))));
    if (!this.state.diagnostic && lesson.id === 'L01' && activity === 'theory') study.append(this.diagnosticInvite(lesson));
    if (activity === 'diagnostic') study.append(this.renderDiagnostic(lesson));
    else if (task) study.append(this.renderPractice(lesson, task, status.prerequisites));
    else if (activity === 'notes') study.append(this.renderNotes(lesson));
    else if (activity === 'checkpoint') study.append(this.renderCheckpoint(lesson));
    else if (activity === 'review') study.append(this.renderReview(lesson, true));
    else if (activity === 'project' && lesson.project) study.append(this.renderProject(lesson));
    else study.append(this.renderTheory(lesson));
    study.append(this.renderFooter(lesson, status.passed, activity, task || undefined));
    return study;
  }

  private renderStages(lesson: Lesson, hasTask: boolean) {
    const current = this.state.current.activity;
    const nav = el('nav', 'stage-tabs');
    nav.setAttribute('aria-label', msg('Частини уроку'));
    const allStages: ReadonlyArray<readonly [string, Message]> = lesson.project ? [...stages, ['project', 'Мініпроєкт']] : stages;
    for (const [id, label] of allStages) {
      const button = action(msg(label), () => {
        if (id === 'notes') this.consultCurrent();
        if (id === 'practice') this.move(lesson.id, this.state.drafts[lesson.id + '/last-exercise'] ?? 'practice');
        else this.move(lesson.id, id);
      }, 'tab-button');
      if (current === id || (id === 'practice' && (hasTask || current === 'review'))) button.setAttribute('aria-current', 'step');
      nav.append(button);
    }
    return nav;
  }

  private section(title: string, content: HTMLElement) {
    return el('section', 'block', el('h2', '', title), content);
  }

  private attachBench(options: BenchOptions) {
    const bench = workbench(options);
    this.benches.push(bench);
    return bench.host;
  }

  private renderPlayground() {
    const input = textarea(workspace.state.playground.stdin, msg('Вхідні дані Python'), value => {
      workspace.update({ playground: { ...workspace.state.playground, stdin: value } });
    });
    input.classList.add('input-code');
    const editor = this.attachBench({
      storageId: 'playground', title: msg('Код пісочниці'), size: 'project', code: workspace.state.playground.code,
      save: code => { workspace.update({ playground: { ...workspace.state.playground, code } }); },
      run: code => ({ code, stdin: input.value === '' ? [] : input.value.replace(/\r\n?/g, '\n').split('\n'), timeoutMs: 12_000 }),
      exportCode: code => download('pymaster-playground.py', code),
    });
    return el('article', 'lesson wide playground',
      el('header', 'lesson-masthead', el('h1', '', msg('Пісочниця Python')),
        el('p', 'standfirst', msg('Запускай власний код і перевіряй ідеї. Чернетка й вивід зберігаються окремо від навчання.'))),
      el('div', 'playground-layout', editor,
        el('aside', 'playground-input', inputLabel(msg('Вхідні дані Python'), input),
          el('p', 'soft-note', msg('Кожен рядок — відповідь на один виклик input().')))));
  }

  private renderTheory(lesson: Lesson) {
    const fragment = el('div');
    const due = reviewItems(this.state, lesson);
    if (due.length) fragment.append(this.renderReview(lesson, false));
    fragment.append(this.section(msg('Навчальні цілі'), el('ul', 'objectives', ...lesson.objectives.map(goal => el('li', '', inline(goal))))));
    fragment.append(this.section(msg('Навіщо це'), textBlock(lesson.mentor.purpose)));
    fragment.append(this.section(msg('Будова запису'), textBlock(lesson.mentor.syntax)));
    fragment.append(this.section(msg('Коли застосувати'), textBlock(lesson.mentor.choice)));
    const diagram = diagrams[lesson.id];
    if (diagram) fragment.append(el('figure', 'diagram', el('div', 'diagram-grid', ...diagram.tokens.map(token => el('span', '', msg(token)))), el('figcaption', '', msg(diagram.caption))));
    fragment.append(this.section(msg('Що відбувається крок за кроком'), textBlock(lesson.mentor.trace)));
    const examples = el('section', 'block', el('h2', '', msg('Виконувані приклади')));
    lesson.examples.forEach((example, index) => {
      const key = lesson.id + '/example/' + index;
      const details = el('details', 'details example-trace',
        el('summary', '', msg('Як змінюються значення')), listText(example.trace, true));
      examples.append(el('div', 'example', el('h3', 'example-head', example.title),
        this.attachBench({
          storageId: key, title: msg('Приклад ') + (index + 1), code: this.state.drafts[key] ?? example.code, reset: example.code,
          save: value => this.saveDraft(key, value),
          run: code => ({ code, stdin: example.stdin, packages: packagesFor(lesson.id) }),
          size: 'small',
        }), details));
    });
    fragment.append(examples, el('aside', 'callout warning', el('h3', '', msg('Типова помилка')), textBlock(lesson.mentor.repair)));
    return fragment;
  }

  private openTask(lesson: Lesson, exercise: Exercise, mode = 'task') {
    this.move(lesson.id, mode + ':' + exercise.id);
  }

  private renderReview(lesson: Lesson, full: boolean) {
    const review = reviewItems(this.state, lesson);
    const summary = el('section', 'callout' + (full ? ' block' : ''));
    summary.append(el('h2', '', msg('Повторення')));
    if (!review.length) summary.append(el('p', '', msg('На сьогодні вправ для повторення немає.')));
    else if (full) {
      summary.append(el('p', '', msg('Спробуй відтворити спосіб на іншій вправі.')));
      const list = el('ul', 'review-list');
      for (const item of review) list.append(el('li', '', action(item.title, () => this.openTask(lesson, item, 'review'), 'link-button')));
      summary.append(list);
    } else {
      summary.append(el('p', '', msg('Вправ для повторення сьогодні: ') + review.length + '.'),
        action(msg('Відкрити повторення'), () => this.move(lesson.id, 'review'), 'button compact'));
    }
    return summary;
  }

  private diagnosticInvite(lesson: Lesson) {
    return el('aside', 'callout', el('h3', '', msg('Знайомий із Python?')),
      el('p', '', msg('Перевір основи за три запитання. Якщо вони знайомі, одразу спробуй контрольні вправи першого уроку.')),
      el('div', 'inline-actions hero-actions',
        action(msg('Коротка діагностика'), () => this.move(lesson.id, 'diagnostic'), 'button compact'),
        action(msg('Почати з пояснення'), () => {
          this.state.diagnostic = true;
          this.move(lesson.id);
        }, 'button compact quiet')));
  }

  private renderDiagnostic(lesson: Lesson) {
    const items = [
      { prompt: msg('Яке значення має count після останнього рядка?'), source: 'count = 2\ncount = 5', answer: '5' },
      { prompt: msg('Що виведе цей рядок?'), source: 'print(7 // 3)', answer: '2' },
      { prompt: msg('Напиши лише оператор порівняння на рівність.'), source: 'left … right', answer: '==' },
    ];
    const section = el('section', 'block', el('h2', '', msg('Коротка діагностика')), el('p', 'soft-note', msg('Допомагає обрати, з чого почати. Поступ курсу за цими відповідями не змінюється.')));
    const fields = items.map((item, index) => {
      const id = 'diagnostic/' + index;
      const field = el('input', 'text-input input-code');
      field.value = this.state.drafts[id] ?? '';
      field.addEventListener('input', () => this.saveDraft(id, field.value));
      section.append(el('div', 'block', pythonBlock(item.source), inputLabel(item.prompt, field)));
      return field;
    });
    const feedback = el('div', 'feedback');
    feedback.setAttribute('aria-live', 'polite');
    const back = action(msg('До пояснення'), () => {
      this.state.diagnostic = true;
      this.move(lesson.id);
    });
    const paintFeedback = (correct: number) => {
      feedback.replaceChildren(el('p', '', msg('Правильних відповідей: ') + correct + msg(' із ') + items.length + '.'));
      if (correct === items.length) feedback.append(action(msg('Одразу до контрольних вправ'), () => {
        const item = getExercise(lesson.checkpoint[0]);
        if (item) this.openTask(lesson, item, 'check');
      }, 'button primary'));
      else feedback.append(el('p', '', msg('Почни з пояснення та прикладів першого уроку.')));
    };
    if (this.diagnosticScore !== undefined) paintFeedback(this.diagnosticScore);
    section.append(el('div', 'inline-actions', action(msg('Перевірити відповіді'), () => {
      this.diagnosticScore = fields.filter((field, index) => field.value.trim() === items[index].answer).length;
      this.state.diagnostic = true;
      this.save();
      paintFeedback(this.diagnosticScore);
    }, 'button primary'), back), feedback);
    return section;
  }

  private consultCurrent() {
    if (workspace.state.view !== 'learning') return;
    const activity = this.state.current.activity;
    const id = activityTask(activity) ?? (activity === 'practice' ? this.lesson()?.tasks[0]?.id : undefined);
    if (id && !this.state.consulted.includes(id)) {
      this.state.consulted.push(id);
      this.save();
    }
    if (this.state.current.lesson === CAPSTONE) this.saveDraft('capstone/' + this.state.current.activity + '/consulted', 'yes');
  }

  private renderPractice(lesson: Lesson, exercise: Exercise, prerequisites: boolean) {
    const owner = lessons.find(item => item.id === unit(exercise.id)) ?? lesson;
    const isVariant = exercise.id.includes('-R');
    const mode = this.state.current.activity.split(':')[0];
    const heading = el('header', 'practice-heading', el('p', 'task-type', (isVariant ? msg('Повторення / ') : '') + msg(typeNames[exercise.format])),
      el('h2', '', exercise.title));
    const instruction = el('div', 'practice-prompt', textBlock(exercise.prompt));
    if (exercise.examples.length) {
      const examples = el('details', 'details', el('summary', '', msg('Приклади до завдання')), listText(exercise.examples));
      instruction.append(examples);
    }
    const chooser = el('nav', 'task-list');
    chooser.setAttribute('aria-label', msg('Вправи уроку'));
    lesson.tasks.forEach((item, index) => {
      const checked = this.state.attempts.some(attempt => attempt.id === item.id && attempt.correct);
      const button = action(String(index + 1) + (checked ? ' ✓' : ''), () => this.openTask(lesson, item), 'button compact task-jump');
      button.setAttribute('aria-label', msg('Вправа ') + (index + 1) + ' — ' + item.title + (checked ? msg(' (перевірено)') : ''));
      if (item.id === exercise.id) button.setAttribute('aria-current', 'step');
      chooser.append(button);
    });
    const left = el('div', '', chooser, heading, instruction);
    const evaluate = el('div', 'feedback');
    evaluate.setAttribute('role', 'status');
    const paintFeedback = ({pass, graded, assistance, result}: AnswerStatus) => {
      const failed = result?.cases?.find(test => !test.ok);
      let details: HTMLElement | undefined;
      if (failed) details = caseFeedback(failed, exercise.id);
      else if (pass && result?.cases) details = el('p', 'soft-note', msg('Пройдено тестів: ') + result.cases.length + '.');
      else if (result?.error) details = el('p', 'soft-note', result.error.type + ' — ' + result.error.message);
      const title = pass ? msg('Перевірку пройдено') : msg('Потрібно виправити відповідь');
      const feedback = el('div', 'callout ' + (pass ? 'success' : 'error'), el('h3', '', title),
        textBlock(pass ? exercise.feedback.pass : exercise.feedback.fail), details);
      if (graded && pass && assistance) {
        feedback.append(el('p', 'soft-note', assistance === 'solution' ? msg('Розв’язок уже відкривали. Для незалежного результату обери іншу вправу.') :
          msg('Збережено як спробу з опорою на матеріал.')));
      } else if (!graded) feedback.append(el('p', 'soft-note', msg('Результат показано в режимі попереднього перегляду.')));
      const alternatives = remediation(owner, exercise, this.state);
      if (alternatives.length) {
        const actions = pass && assistance !== 'solution' ? alternatives.slice(0, 1) : alternatives;
        feedback.append(el('div', 'inline-actions', ...actions.map(related =>
          action(msg('Спробувати: ') + related.title, () => this.openTask(lesson, related, mode === 'review' ? 'review' : 'task'), 'button compact'))));
      }
      if (!pass) feedback.append(action(msg('Повернутися до пояснення'), () => this.move(owner.id), 'link-button'));
      evaluate.replaceChildren(feedback);
    };
    const showFeedback = (pass: boolean, result?: RunResult) => {
      const graded = (mode === 'review' || prerequisites) && exercise.prerequisites.every(id => {
        const earlier = lessons.find(row => row.id === id);
        return earlier !== undefined && lessonStatus(this.state, earlier).passed;
      });
      const attempt = graded ? recordAttempt(this.state, owner.id, exercise, pass) : undefined;
      if (attempt) this.save();
      this.renderRail();
      const assessment: AnswerStatus = {
        pass, graded, result,
        assistance: attempt?.revealed ? 'solution' : attempt?.hint || attempt?.reference ? 'reference' : undefined,
      };
      this.answerStatus.set(exercise.id, assessment);
      paintFeedback(assessment);
    };
    const saved = this.answerStatus.get(exercise.id);
    if (saved) paintFeedback(saved);
    else {
      const previous = this.state.attempts.findLast(attempt => attempt.id === exercise.id);
      if (previous) evaluate.append(el('p', 'soft-note', previous.correct ? msg('Попередня відповідь пройшла перевірку.') : msg('Попередня відповідь потребувала виправлення.')));
    }

    left.append(this.renderHints(lesson, exercise));
    const grade = pythonGrade(exercise);
    let answer: HTMLElement;
    if (grade) {
      const preview = grade.cases[0];
      const packages = packagesFor(owner.id);
      answer = this.attachBench({
        storageId: exercise.id, title: exercise.format === 'recall' ? msg('Вираз Python') : msg('Редактор Python'),
        code: this.state.drafts[exercise.id] ?? exercise.starter, save: value => this.saveDraft(exercise.id, value),
        run: input => ({
          code: (preview?.setup ? preview.setup + '\n' : '') + (grade.kind === 'expression' ? 'print((' + input + '))' : input),
          stdin: preview?.stdin, packages,
          learnerLineOffset: preview?.setup ? preview.setup.split('\n').length : 0,
        }),
        check: code => ({ code, grade, packages }),
        onCheck: result => {
          if (result.status === 'stopped' || result.status === 'unavailable') return;
          const pass = result.status === 'ok' && Boolean(result.cases?.length) && result.cases!.every(test => test.ok);
          showFeedback(pass, result);
        },
      });
    } else {
      answer = this.renderWrittenAnswer(exercise, showFeedback);
    }
    return el('section', 'practice-layout', left, el('div', '', answer, evaluate));
  }

  private renderWrittenAnswer(exercise: Exercise, show: (pass: boolean) => void) {
    const grade = exercise.grade;
    const panel = el('div', 'answer-panel');
    const key = exercise.id;
    let validate: () => boolean = () => false;
    if (grade.kind === 'choice') {
      const control = el('fieldset', 'answer-choices', el('legend', '', msg('Обери відповідь')));
      grade.options.forEach((option, index) => {
        const field = el('input');
        field.type = 'radio';
        field.name = key;
        field.value = String(index);
        field.checked = this.state.drafts[key] === field.value;
        field.addEventListener('change', () => this.saveDraft(key, field.value));
        control.append(el('label', 'answer-choice', field, el('span', '', inline(option))));
      });
      panel.append(control);
      validate = () => this.state.drafts[key] === String(grade.answer);
    } else if (grade.kind === 'order') {
      const rows = el('ol', 'order-list');
      const original = grade.options.map((_, index) => index);
      const stored = this.state.drafts[key]?.split(',').map(Number);
      const order = stored?.length === original.length && stored.every(i => original.includes(i)) && new Set(stored).size === original.length
        ? stored : [...original];
      const render = () => {
        rows.replaceChildren(...order.map((item, index) => {
          const shift = (delta: number) => {
            const next = index + delta;
            if (next < 0 || next >= order.length) return;
            [order[index], order[next]] = [order[next], order[index]];
            this.saveDraft(key, order.join(','));
            render();
            rows.children[next]?.querySelector<HTMLButtonElement>(delta > 0 ? 'button:last-child' : 'button:first-child')?.focus();
          };
          const up = action(msg('Вище'), () => shift(-1), 'button compact');
          const down = action(msg('Нижче'), () => shift(1), 'button compact');
          up.disabled = index === 0;
          down.disabled = index === order.length - 1;
          up.setAttribute('aria-label', msg('Підняти рядок ') + (index + 1));
          down.setAttribute('aria-label', msg('Опустити рядок ') + (index + 1));
          return el('li', '', el('div', 'order-row', pythonInline(grade.options[item]), el('div', 'inline-actions', up, down)));
        }));
      };
      render();
      panel.append(rows);
      validate = () => order.length === grade.answer.length && order.every((item, index) => item === grade.answer[index]);
    } else if (grade.kind === 'trace') {
      const field = textarea(this.state.drafts[key] ?? exercise.starter, msg('Твоя відповідь'), value => this.saveDraft(key, value));
      field.classList.add('input-code');
      panel.append(inputLabel(msg('Твоя відповідь'), field));
      validate = () => [grade.answer, ...(grade.equivalents ?? [])].map(normalizeTrace).includes(normalizeTrace(field.value));
    }
    panel.append(el('div', 'inline-actions', action(msg('Перевірити'), () => show(validate()), 'button primary')));
    return panel;
  }

  private renderHints(lesson: Lesson, exercise: Exercise) {
    const level = () => this.state.hints[exercise.id] ?? 0;
    let open = level() > 0;
    let showWorked = false;
    let solution: Awaited<ReturnType<typeof getSolution>>;
    let loading = false;
    let loadFailed = false;
    const container = el('div', 'task-help');
    const reveal = async (restore = false) => {
      loading = true;
      loadFailed = false;
      render();
      try {
        solution ??= await getSolution(exercise.id);
        if (!container.isConnected) return;
        if (!solution) throw new Error(msg('Розв’язок відсутній.'));
        if (!this.state.revealed.includes(exercise.id)) {
          markReveal(this.state, exercise);
          this.save();
          this.renderRail();
        }
        this.openSolution = exercise.id;
        showWorked = true;
      } catch {
        loadFailed = true;
      } finally {
        loading = false;
        if (container.isConnected) {
          render();
          if (!restore) container.querySelector<HTMLElement>(showWorked ? '.solution-box' : '[data-solution]')?.focus();
        }
      }
    };
    const render = () => {
      const controls = el('div', 'inline-actions');
      const count = level();
      if (count < exercise.hints.length) controls.append(action(count ? msg('Наступна підказка') : msg('Підказка'), () => {
        this.state.hints[exercise.id] = count + 1;
        open = true;
        this.save();
        render();
        container.querySelector<HTMLElement>('.hint-box')?.focus();
      }, 'button compact'));
      if (count) {
        const hintToggle = action(open ? msg('Сховати підказки') : msg('Показати відкриті підказки'), () => {
          open = !open;
          render();
          (open ? container.querySelector<HTMLElement>('.hint-box') : container.querySelector<HTMLElement>('[data-hints]'))?.focus();
        }, 'link-button');
        hintToggle.dataset.hints = '';
        hintToggle.setAttribute('aria-expanded', String(open));
        controls.append(hintToggle);
      }
      const toggleSolution = action(loading ? msg('Завантажуємо розв’язок…') : showWorked ? msg('Сховати розв’язок') : msg('Показати розв’язок'), () => {
        if (showWorked) {
          showWorked = false;
          this.openSolution = undefined;
          render();
          container.querySelector<HTMLElement>('[data-solution]')?.focus();
          return;
        }
        if (this.state.revealed.includes(exercise.id)) void reveal();
        else this.ask(msg('Відкрити розв’язок?'), msg('Після перегляду для незалежної перевірки знадобиться інша вправа.'), msg('Відкрити'), () => void reveal());
      }, 'link-button');
      toggleSolution.disabled = loading;
      toggleSolution.dataset.solution = '';
      toggleSolution.setAttribute('aria-expanded', String(showWorked));
      controls.append(toggleSolution);
      container.replaceChildren(controls);
      if (loadFailed) {
        const error = el('p', 'soft-note', msg('Не вдалося відкрити розв’язок. Спробуй ще раз.'));
        error.setAttribute('role', 'status');
        container.append(error);
      }
      if (open && count) {
        const hints = exercise.hints.slice(0, count).map((hint, index) => el('li', '', el('strong', '', msg(hintNames[index]) + '. '),
          index === 3 && hint.includes('\n') ? pythonBlock(hint, 'hint-code') : inline(hint)));
        const hintBox = el('div', 'hint-box', el('ol', 'plain-list', ...hints));
        hintBox.tabIndex = -1;
        container.append(hintBox);
      }
      if (showWorked && solution) {
        let example = String(solution.answer);
        if (exercise.grade.kind === 'choice') example = exercise.grade.options[Number(solution.answer)];
        if (exercise.grade.kind === 'order' && Array.isArray(solution.answer)) example = solution.answer.map(index => {
          const grade = exercise.grade;
          return grade.kind === 'order' ? grade.options[index] : '';
        }).join('\n');
        const format = exercise.grade.kind;
        const code = format === 'trace' ? el('pre', '', el('code', '', example)) : pythonBlock(example);
        const box = el('div', 'callout warning solution-box', el('h3', '', msg('Розв’язок')), code, textBlock(solution.explanation));
        box.tabIndex = -1;
        const owner = lessons.find(item => item.id === unit(exercise.id)) ?? lesson;
        box.append(el('div', 'inline-actions', ...remediation(owner, exercise, this.state).map(item =>
          action(msg('Нова вправа: ') + item.title, () => this.openTask(lesson, item), 'button compact'))));
        container.append(box);
      }
    };
    if (this.openSolution === exercise.id) void reveal(true);
    else render();
    return container;
  }

  private renderNotes(lesson: Lesson) {
    const notes = textarea(this.state.notes[lesson.id] ?? '', msg('Запис для себе'), value => {
      this.state.notes[lesson.id] = value;
      this.save();
    });
    const previous = [...lesson.tasks, ...lesson.variants].filter(item => {
      const last = this.state.attempts.findLast(attempt => attempt.id === item.id);
      return last && !last.correct;
    });
    const pane = el('div');
    pane.append(this.section(msg('Коротко про цей урок'), listText(lesson.notes)));
    pane.append(this.section(msg('Твої нотатки'), el('div', '',
      el('p', 'soft-note', msg('Запиши правило своїми словами та додай короткий приклад. Текст зберігається під час введення.')),
      inputLabel(msg('Запис для себе'), notes), action(msg('Довідник уроку'), () => this.showReference(), 'button'))));
    if (previous.length) pane.append(this.section(msg('Вправи, до яких варто повернутися'), el('ul', 'plain-list', ...previous.map(item =>
      el('li', '', action(item.title, () => this.openTask(lesson, item), 'link-button'))))));
    return pane;
  }

  private renderCheckpoint(lesson: Lesson) {
    const status = lessonStatus(this.state, lesson);
    const section = el('section', 'block', el('h2', '', msg('Контроль уроку')), textBlock(lesson.summary));
    section.append(el('div', 'callout',
      el('h3', '', status.passed ? msg('Урок пройдено') : msg('Перевір готовність')),
      el('p', '', msg('Вправи без підказок, розв’язку й звернення до довідника: ') + status.hits + msg(' із ') + status.total + msg('. Необхідно щонайменше ') + status.goal + msg(', зокрема дві вправи з кодом.')),
      el('p', 'soft-note', msg('Самостійно перевірених вправ із кодом: ') + status.coding + msg('. Після проходження попередніх уроків можна рухатися далі.'))));
    const list = el('ul', 'plain-list');
    for (const id of lesson.checkpoint) {
      const exercise = getExercise(id);
      if (!exercise) continue;
      const passed = status.credited.includes(id);
      list.append(el('li', '', action(exercise.title, () => this.openTask(lesson, exercise, 'check'), 'link-button'), passed ? ' ✓' : ''));
    }
    section.append(list);
    const skills = el('ul', 'status-list', ...lesson.skills.map(skill => {
      const evidence = mastery(this.state, skill.id);
      return el('li', '', el('span', '', skill.label), el('span', '', evidence.needsReview ? msg('Потребує повторення') : msg(masteryNames[evidence.level])));
    }));
    section.append(el('section', 'block feedback', el('h3', '', msg('Що вже виходить')), skills));
    return section;
  }

  private renderFooter(lesson: Lesson, passed: boolean, activity: string, task?: Exercise) {
    const footer = el('footer', 'lesson-footer');
    const position = courseOutline.findIndex(row => row.id === lesson.id);
    const prev = courseOutline[position - 1];
    const next = courseOutline[position + 1];
    const previousControl = prev ? action(msg('Попередній урок'), () => this.move(prev.id), 'button quiet secondary') : el('span', 'secondary');
    footer.append(previousControl);
    if (activity === 'diagnostic') return footer;
    let label = msg('До практики');
    let advance = () => this.move(lesson.id, 'practice');
    if (task) {
      const mode = activity.split(':')[0];
      const sequence = mode === 'check' ? lesson.checkpoint.map(getExercise).filter((exercise): exercise is Exercise => Boolean(exercise)) : lesson.tasks;
      const idx = sequence.findIndex(item => item.id === task.id);
      const following = idx >= 0 ? sequence[idx + 1] : undefined;
      label = following ? msg('Наступна вправа') : mode === 'review' ? msg('До повторення') : mode === 'check' ? msg('До підсумку') : msg('До нотаток');
      advance = following ? () => this.openTask(lesson, following, mode) :
        () => this.move(lesson.id, mode === 'review' ? 'review' : mode === 'check' ? 'checkpoint' : 'notes');
    } else if (activity === 'notes' || activity === 'project') {
      label = msg('До підсумку');
      advance = () => this.move(lesson.id, 'checkpoint');
    } else if (activity === 'checkpoint') {
      if (passed) {
        label = next ? msg('Наступний урок') : msg('До підсумкового проєкту');
        advance = () => this.move(next?.id ?? CAPSTONE, next ? 'theory' : capstones[0]?.id);
      } else {
        label = msg('Контрольні вправи');
        advance = () => {
          const credited = lessonStatus(this.state, lesson).credited;
          const item = lesson.checkpoint.filter(id => !credited.includes(id)).map(getExercise).find(Boolean);
          const fallback = item ?? getExercise(lesson.checkpoint[0]);
          if (fallback) this.openTask(lesson, fallback, 'check');
        };
      }
    } else if (activity === 'review') {
      label = msg('До пояснення');
      advance = () => this.move(lesson.id);
    }
    footer.append(action(label, advance, 'button primary'));
    return footer;
  }

  private renderProject(lesson: Lesson) {
    const project = lesson.project!;
    const key = lesson.id + '/project';
    const checks = el('div', 'copy-panel');
    project.checks.forEach((item, index) => {
      const storage = key + '/check/' + index;
      const box = el('input');
      box.type = 'checkbox';
      box.checked = this.state.drafts[storage] === 'yes';
      box.addEventListener('change', () => this.saveDraft(storage, box.checked ? 'yes' : ''));
      checks.append(el('label', 'check-row', box, el('span', '', inline(item))));
    });
    const content = el('div', '',
      el('h2', '', project.title),
      el('p', 'soft-note', msg('Орієнтир для обсягу — ') + project.length + msg('. Перевір поведінку програми за пунктами нижче.')),
      textBlock(project.prompt), checks);
    const standardInput = lesson.id >= 'L26' ? textarea(this.state.drafts[key + '/stdin'] ?? '', msg('Вхідні дані Python'),
      value => this.saveDraft(key + '/stdin', value)) : undefined;
    if (standardInput) standardInput.classList.add('input-code');
    const bench = this.attachBench({
      storageId: key, title: msg('Код мініпроєкту'), code: this.state.drafts[key] ?? '', size: 'project',
      save: value => this.saveDraft(key, value), run: code => ({ code, packages: packagesFor(lesson.id),
        stdin: standardInput?.value ? standardInput.value.split(/\r?\n/) : [], timeoutMs: 12_000 }),
      exportCode: code => download('pymaster-' + lesson.id.toLowerCase() + '.py', code),
    });
    return el('section', 'practice-layout', content, el('div', '', bench, standardInput ? el('div', 'feedback',
      inputLabel(msg('Вхідні дані Python'), standardInput), el('p', 'soft-note', msg('Один рядок на виклик input(). Додай команду виходу.'))) : undefined));
  }

  private renderCapstone() {
    const chosen = capstones.find(item => item.id === this.state.current.activity) ?? capstones[0];
    const article = el('article', 'lesson wide');
    article.append(el('header', 'lesson-masthead',
      el('span', 'eyebrow', msg('Після 30 уроків')), el('h1', '', msg('Підсумковий проєкт')),
      el('p', 'standfirst', msg('Напиши власну консольну програму. Орієнтир — приблизно 80–120 зрозумілих рядків. Перевіряй поведінку та пояснюй рішення.'))));
    if (!chosen) return article;
    const last = lessons.find(item => item.id === 'L30');
    const unlocked = Boolean(last && lessonStatus(this.state, last).passed);
    if (!unlocked) article.append(el('div', 'callout warning', el('p', '', msg('Можеш почати проєкт і зберегти код. Підсумковий результат з’явиться після проходження уроку 30.'))));
    const options = el('nav', 'stage-tabs');
    options.setAttribute('aria-label', msg('Варіанти проєкту'));
    capstones.forEach(option => {
      const button = action(option.title, () => this.move(CAPSTONE, option.id), 'tab-button');
      if (chosen === option) button.setAttribute('aria-current', 'step');
      options.append(button);
    });
    article.append(options);
    const key = 'capstone/' + chosen.id;
    let ran = this.capstoneRuns.get(key) === 'ok';
    const input = textarea(this.state.drafts[key + '/stdin'] ?? '', msg('Вхідні дані Python'), value => {
      ran = false;
      this.capstoneRuns.delete(key);
      this.saveDraft(key + '/stdin', value);
    });
    input.classList.add('input-code');
    const inputDescription = el('p', 'soft-note', msg('Кожен рядок — окрема відповідь на input(). Додай команду виходу. Коли рядки закінчаться, наступне читання викличе EOFError.'));
    const resultNotice = el('p', 'soft-note');
    resultNotice.setAttribute('role', 'status');
    const updateRunNotice = (status: RunResult['status']) => {
      const text: Partial<Record<RunResult['status'], Message>> = {
        ok: 'Програма завершилася. Зістав вивід з очікуваним сценарієм і познач перевірені пункти.',
        error: 'Програма завершилася помилкою. Перевір повідомлення і повтори запуск.',
      };
      resultNotice.textContent = msg(text[status] ?? 'Перевір повідомлення про виконання перед оцінюванням.');
    };
    const lastRun = this.capstoneRuns.get(key);
    if (lastRun) updateRunNotice(lastRun);
    const bench = this.attachBench({
      storageId: key, title: msg('Код самостійного проєкту'), size: 'project', code: this.state.drafts[key] ?? '',
      save: value => {
        ran = false;
        this.capstoneRuns.delete(key);
        this.saveDraft(key, value);
      },
      run: (code) => ({ code, stdin: input.value === '' ? [] : input.value.split(/\r?\n/), timeoutMs: 12_000 }),
      onRun: result => {
        ran = result.status === 'ok';
        this.capstoneRuns.set(key, result.status);
        updateRunNotice(result.status);
      },
      exportCode: code => download('pymaster-' + chosen.id + '.py', code),
    });
    const task = el('div', '', el('h2', '', chosen.title), textBlock(chosen.prompt),
      el('div', 'copy-panel', el('h3', '', msg('Дані для пробного запуску')), textBlock(chosen.data)));
    const right = el('div', '', bench, el('div', 'feedback', inputLabel(msg('Вхідні дані Python'), input), inputDescription, resultNotice));
    article.append(el('section', 'practice-layout', task, right));
    const checklist = el('div', 'copy-panel');
    const checks = chosen.checks.map((description, index) => {
      const storage = key + '/check/' + index;
      const box = el('input');
      box.type = 'checkbox';
      box.checked = this.state.drafts[storage] === 'yes';
      box.addEventListener('change', () => this.saveDraft(storage, box.checked ? 'yes' : ''));
      checklist.append(el('label', 'check-row', box, el('span', '', inline(description))));
      return box;
    });
    const changePanel = el('div', 'callout');
    const updateChange = () => {
      changePanel.replaceChildren(el('h3', '', msg('Нове завдання після пробного запуску')));
      if (this.state.drafts[key + '/change'] === 'yes') changePanel.append(textBlock(chosen.change));
      else changePanel.append(el('p', '', msg('Відкрий завдання після того, як перевіриш базові сценарії.')),
        action(msg('Відкрити нову умову'), () => {
          if (!checks.every(box => box.checked)) {
            notice.textContent = msg('Спершу перевір поведінку програми за списком сценаріїв.');
            return;
          }
          this.saveDraft(key + '/change', 'yes');
          updateChange();
          changePanel.focus();
        }, 'button compact'));
    };
    changePanel.tabIndex = -1;
    const notice = el('p', 'soft-note');
    notice.setAttribute('role', 'status');
    updateChange();
    const explanation = textarea(this.state.drafts[key + '/explanation'] ?? this.state.capstone[chosen.id]?.explanation ?? '',
      msg('Пояснення своєї роботи'), value => this.saveDraft(key + '/explanation', value));
    const scores = [
      { label: msg('Основні можливості'), max: 40 },
      { label: msg('Помилкові та граничні дані'), max: 20 },
      { label: msg('Декомпозиція і читабельність'), max: 15 },
      { label: msg('Самостійне пояснення'), max: 10 },
      { label: msg('Виконання нової умови'), max: 15 },
    ];
    const fields = scores.map(({ label, max }, index) => {
      const field = el('input', 'text-input rubric-score');
      const storage = key + '/score/' + index;
      field.type = 'number';
      field.min = '0';
      field.max = String(max);
      field.step = '1';
      field.value = this.state.drafts[storage] ?? '';
      field.addEventListener('input', () => this.saveDraft(storage, field.value));
      return { field, label, max };
    });
    const prior = this.state.capstone[chosen.id];
    if (prior) notice.textContent = msg('Збережено: ') + prior.score + msg(' зі 100. ') + (prior.essential && prior.score >= 80 ? msg('Умови підсумку виконано.') : msg('Переглянь результати перевірок.')) +
      (prior.assisted ? msg(' Використано матеріали довідника.') : '');
    const section = el('section', 'block feedback');
    const submit = action(msg('Зберегти самооцінку'), () => {
      if (!unlocked) {
        notice.textContent = msg('Підсумок можна зберегти після проходження уроку 30.');
        return;
      }
      if (!ran) {
        notice.textContent = msg('Спершу зроби успішний пробний запуск у цій вкладці.');
        return;
      }
      if (fields.some(({ field }) => field.value === '' || !field.validity.valid) || !explanation.value.trim()) {
        notice.textContent = msg('Заповни оцінки в указаних межах і додай пояснення.');
        return;
      }
      if (Number(fields[4].field.value) > 0 && this.state.drafts[key + '/change'] !== 'yes') {
        notice.textContent = msg('Бали за нову умову можна виставити після її відкриття та виконання.');
        return;
      }
      const score = fields.reduce((total, { field }) => total + Number(field.value), 0);
      const essential = checks.every(box => box.checked);
      const assisted = this.state.drafts[key + '/consulted'] === 'yes';
      this.state.capstone[chosen.id] = { score, essential, assisted, explanation: explanation.value, at: Date.now() };
      this.save();
      notice.textContent = msg('Збережено: ') + score + msg(' зі 100. ') + (essential && score >= 80 ? msg('Умови підсумку виконано.') : msg('Переглянь результати перевірок.')) +
        (assisted ? msg(' Використано матеріали довідника.') : '');
    }, 'button primary');
    section.append(el('h2', '', msg('Перевір свою програму')), checklist, el('div', 'feedback', changePanel),
      el('h2', '', msg('Самооцінка')), el('p', 'soft-note', msg('Зістав поведінку програми з вимогами. Ціль — щонайменше 80 зі 100 та виконані основні сценарії.')),
      inputLabel(msg('Чому обрав цю структуру даних? Поясни одну функцію, цикл, правило перевірки і виправлену помилку.'), explanation),
      el('div', 'rubric-grid', ...fields.map(({ field, label, max }) => inputLabel(label + ' (0–' + max + ')', field))), submit, notice);
    article.append(section, el('footer', 'lesson-footer', action(msg('До уроку 30'), () => this.move('L30'), 'button')));
    return article;
  }

  private dialog(title: string, className = 'drawer') {
    const panel = el('dialog', className);
    const heading = el('h2', '', title);
    heading.id = 'dialog-title-' + Math.random().toString(36).slice(2);
    panel.setAttribute('aria-labelledby', heading.id);
    panel.append(el('div', 'drawer-head', heading, action(msg('Закрити'), () => panel.close(), 'button compact')));
    panel.addEventListener('close', () => panel.remove(), { once: true });
    return panel;
  }

  private showDialog(panel: HTMLDialogElement) {
    this.target.append(panel);
    panel.showModal();
  }

  private ask(title: string, explanation: string, affirmative: string, accept: () => void) {
    const dialog = this.dialog(title, 'confirm');
    const cancel = action(msg('Скасувати'), () => dialog.close(), 'button');
    dialog.append(el('p', '', explanation), el('div', 'inline-actions', cancel, action(affirmative, () => {
      dialog.close();
      accept();
    }, 'button primary')));
    this.showDialog(dialog);
    cancel.focus();
  }

  private showReference() {
    this.consultCurrent();
    const dialog = this.dialog(msg('Довідник Python'));
    const query = el('input', 'text-input');
    query.type = 'search';
    query.placeholder = msg('Наприклад: остача, знайти, список');
    query.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      dialog.close();
    });
    const output = el('div', 'references');
    const count = el('p', 'soft-note');
    count.setAttribute('aria-live', 'polite');
    const current = workspace.state.view === 'learning' ? this.lesson()?.id : undefined;
    const lexicon = lessons.flatMap(lesson => lesson.references.map((entry, index) => ({
      entry, lesson: lesson.id, key: lesson.id + ':' + index,
    })));
    let pinnedOnly = false;
    const pinned = action(msg('Закріплені'), () => {
      pinnedOnly = !pinnedOnly;
      pinned.setAttribute('aria-pressed', String(pinnedOnly));
      render();
    }, 'button compact');
    pinned.setAttribute('aria-pressed', 'false');
    const render = () => {
      const locale = language();
      const phrase = query.value.toLocaleLowerCase(locale).trim();
      const words = phrase.split(/\s+/u).filter(Boolean);
      const meaningfulWords = locale === 'en' ? words.filter(word => !searchStopWords.has(word)) : words;
      const terms = meaningfulWords.length ? meaningfulWords : words;
      const textFor = (entry: Reference) =>
        [entry.name, entry.signature, entry.applies, entry.types, ...entry.keywords].join(' ').toLocaleLowerCase(locale);
      const found = lexicon.filter(({ key, entry, lesson }) => {
        if (pinnedOnly && !this.state.pinned.includes(key)) return false;
        if (!terms.length && !pinnedOnly && current && lesson !== current && !this.state.pinned.includes(key)) return false;
        const text = textFor(entry);
        return terms.every(term => text.includes(term));
      }).sort((a, b) => {
        const exact = (entry: Reference) => phrase && textFor(entry).includes(phrase) ? 1 : 0;
        return exact(b.entry) - exact(a.entry) || Number(this.state.pinned.includes(b.key)) - Number(this.state.pinned.includes(a.key));
      });
      count.textContent = found.length ? msg('Записів: ') + found.length : msg('За цим запитом записів немає.');
      output.replaceChildren(...found.map(({ key, entry, lesson }) => this.referenceCard(key, entry, lesson, render)));
    };
    query.addEventListener('input', render);
    dialog.append(inputLabel(msg('Знайти за назвою чи наміром'), query), pinned, count, output);
    this.showDialog(dialog);
    render();
    query.focus();
  }

  private referenceCard(key: string, reference: Reference, lesson: string, refresh: () => void) {
    const isPinned = this.state.pinned.includes(key);
    const button = action(isPinned ? msg('Відкріпити') : msg('Закріпити'), () => {
      this.state.pinned = isPinned ? this.state.pinned.filter(item => item !== key) : [...this.state.pinned, key];
      this.save();
      refresh();
      const replacement = Array.from(this.target.querySelectorAll<HTMLButtonElement>('button[data-ref]')).find(node => node.dataset.ref === key);
      (replacement ?? this.target.querySelector<HTMLInputElement>('dialog[open] input[type=search]'))?.focus();
    }, 'button compact');
    button.dataset.ref = key;
    button.setAttribute('aria-pressed', String(isPinned));
    button.setAttribute('aria-label', (isPinned ? msg('Відкріпити ') : msg('Закріпити ')) + reference.name);
    const properties = el('dl', '', el('dt', '', msg('Запис')), el('dd', '', pythonInline(reference.signature)),
      el('dt', '', msg('Вхід і результат')), el('dd', '', inline(reference.types)),
      el('dt', '', msg('Зміна даних')), el('dd', '', inline(reference.mutation)),
      el('dt', '', msg('Застосування')), el('dd', '', inline(reference.applies)));
    return el('article', 'reference', el('div', 'reference-head', el('h3', '', reference.name), button),
      el('p', 'soft-note', msg('Урок ') + lesson.slice(1)), properties, pythonBlock(reference.example),
      reference.nonexample ? el('p', 'soft-note', el('strong', '', msg('Поширена плутанина. ')), inline(reference.nonexample)) : null);
  }

  private showSettings(focusLanguage = false) {
    const panel = this.dialog(msg('Налаштування'));
    const message = el('p', 'soft-note');
    message.setAttribute('role', 'status');
    const languageSelect = el('select', 'text-input');
    const languageOptions: ReadonlyArray<readonly [Language, Message]> = [['uk', 'Українська'], ['en', 'Англійська']];
    for (const [code, label] of languageOptions) {
      const option = el('option', '', msg(label) + (code === 'uk' ? ' · UA' : ' · EN'));
      option.value = code;
      languageSelect.append(option);
    }
    languageSelect.value = language();
    languageSelect.addEventListener('change', () => {
      const selected = languageSelect.value;
      if ((selected === 'uk' || selected === 'en') && selected !== language()) {
        panel.close();
        setLanguage(selected);
        this.showSettings(true);
      }
    });
    panel.append(el('section', 'settings-section', inputLabel(msg('Мова інтерфейсу'), languageSelect)));
    const fontSize = el('select', 'text-input');
    for (let size = 12; size <= 22; size++) {
      const option = el('option', '', size + ' px');
      option.value = String(size);
      fontSize.append(option);
    }
    fontSize.value = String(workspace.state.editorFontSize);
    fontSize.addEventListener('change', () => {
      workspace.update({ editorFontSize: Number(fontSize.value) });
      for (const bench of this.benches) bench.updatePreferences();
    });
    const commentMode = el('input');
    commentMode.type = 'checkbox';
    commentMode.checked = workspace.state.betterComments;
    commentMode.addEventListener('change', () => {
      workspace.update({ betterComments: commentMode.checked });
      for (const bench of this.benches) bench.updatePreferences();
    });
    panel.append(el('section', 'settings-section', el('h3', '', msg('Редактор Python')),
      inputLabel(msg('Розмір шрифту редактора'), fontSize),
      el('label', 'check-row settings-check', commentMode, el('span', '', msg('Покращені коментарі'))),
      el('p', 'soft-note', msg('Tab і Shift+Tab змінюють відступ. Щоб вийти з редактора клавіатурою, натисни Esc, а потім Tab.'))));
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', async () => {
      const selected = file.files?.[0];
      file.value = '';
      if (!selected) return;
      try {
        if (selected.size > 10_000_000) throw new Error(msg('Файл завеликий.'));
        const incoming = parseBackup(await selected.text());
        if (!panel.open) return;
        this.ask(msg('Імпортувати поступ?'), msg('Імпорт замінить спроби, чернетки та нотатки поточного курсу.'), msg('Замінити поступ'), () => {
          panel.close();
          workspace.clearLearning();
          this.state = incoming;
          this.answerStatus.clear();
          this.capstoneRuns.clear();
          this.openSolution = this.diagnosticScore = undefined;
          this.save();
          this.render(true);
        });
      } catch {
        message.textContent = msg('Не вдалося імпортувати. Перевір формат і версію резервної копії.');
      }
    });
    panel.append(el('h3', '', msg('Локальні дані')),
      el('p', '', msg('Чернетки, спроби й нотатки зберігаються в цьому профілі браузера. Резервна копія містить усі ці записи.')),
      el('div', 'settings-actions',
        action(msg('Експорт резервної копії'), () => {
          download('pymaster-progress-v1.json', serialize(this.state), 'application/json;charset=utf-8');
          message.textContent = msg('Резервну копію передано браузеру для збереження.');
        }),
        action(msg('Імпорт резервної копії'), () => file.click()),
        action(msg('Скинути поступ'), () => this.ask(msg('Скинути весь поступ?'), msg('Чернетки, спроби та нотатки буде видалено з цього профілю браузера.'), msg('Скинути'), () => {
          panel.close();
          workspace.clearLearning();
          this.state = newProgress();
          this.answerStatus.clear();
          this.capstoneRuns.clear();
          this.openSolution = this.diagnosticScore = undefined;
          this.save();
          this.render(true);
        }))),
      file, message,
      el('p', 'soft-note', msg('Python працює в окремому робочому потоці браузера. Середовище призначене для власного навчального коду. Для запуску чужого коду потрібна захищена ізольована система.')));
    this.showDialog(panel);
    if (focusLanguage) languageSelect.focus({ preventScroll: true });
  }
}

export function mountApp(target: HTMLElement) {
  new CourseApp(target);
}
