import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packagedApp = process.env.PYMASTER_QA_APP_DIR;
const port = process.env.PYMASTER_QA_PORT ?? '4188';
const origin = 'http://127.0.0.1:' + port;
const evidence = join(root, 'test-results', 'localization');
const screenshotsDir = join(evidence, 'screenshots', 'en');
const progressKey = 'pymaster.progress.v1';
const workspaceKey = 'pymaster.workspace.v1';
const executablePath = [
  process.env.PYMASTER_CHROME,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find(path => path && existsSync(path));
assert.ok(executablePath, 'Set PYMASTER_CHROME to a Chromium executable.');
const appOnly = { PYMASTER_NO_OPEN: '1', PYMASTER_QA_PORT: port };
const browserErrors = [];
const offOriginRequests = [];
const passed = [];
const screenshots = [];
const profiles = [];
let launcher;
let context;
let version;
let failure;
await mkdir(evidence, { recursive: true });
await mkdir(screenshotsDir, { recursive: true });

function mark(message) { passed.push(message); console.log('PASS ' + message); }
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const isUkrainian = lang => /^uk(?:-|$)/i.test(lang);
const top = page => page.locator('.top-nav');
const firstBench = page => page.locator('.workbench').first();
const editor = page => firstBench(page).locator('.cm-content');
const editorSource = async page => (await editor(page).locator('.cm-line').allTextContents()).join('\n');
const terminal = page => firstBench(page).locator('.terminal');
const showActivity = page => page.locator('.practice-heading h2');
const task = (page, ordinal) => page.locator('.task-list .task-jump').nth(ordinal - 1);
const go = (page, name) => button(top(page), name).click();
const exactText = (scope, value) => scope.getByText(value, { exact: true });
const readJSON = async file => JSON.parse(await readFile(join(root, file), 'utf8'));
const readProgress = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), progressKey);
const readWorkspace = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), workspaceKey);

const ua = {
  lang: 'uk', home: 'Головна', learning: 'Навчання', reference: 'Довідник', playground: 'Пісочниця', playgroundHeading: /Пісочниця/u,
  settings: 'Налаштування', theory: 'Пояснення', practice: 'Практика', notes: 'Нотатки', checkpoint: 'Підсумок',
  run: 'Запустити', check: 'Перевірити', close: 'Закрити', success: 'Перевірку пройдено', wrong: 'Потрібно виправити відповідь',
  passConsole: /Усі тести пройдено/u, failConsole: /Є невдалі тести/u, exception: /Виняток Python/u, syntax: /Синтаксична помилка/u,
  referenceHeading: /Довідник/u, output: 'Стандартний вивід', noteField: 'Запис для себе',
};
const en = {
  lang: 'en', home: 'Home', learning: 'Learn', reference: 'Reference', playground: 'Playground', playgroundHeading: /Playground/iu,
  settings: 'Settings', theory: 'Explanation', practice: 'Practice', notes: 'Notes', checkpoint: 'Summary',
  run: 'Run', check: 'Check', close: 'Close', success: 'Check passed', wrong: 'Revise your answer',
  passConsole: /all tests passed/iu, failConsole: /failed tests|tests failed/iu, exception: /Python exception/iu, syntax: /syntax error/iu,
  referenceHeading: /Reference/iu, output: 'Standard output', noteField: 'Your notes',
};

async function launch() {
  const command = process.platform === 'win32' ? 'cmd.exe' : process.execPath;
  const args = process.platform === 'win32' ? ['/d', '/c', 'Start-PyMaster.cmd'] : ['scripts/serve.mjs'];
  const env = { ...process.env, ...appOnly };
  if (packagedApp) {
    assert.equal(process.platform, 'win32');
    assert.ok(existsSync(join(packagedApp, 'runtime', 'node.exe')));
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
    env.Path = join(process.env.SystemRoot, 'System32');
  }
  launcher = spawn(command, args, { env, cwd: packagedApp ?? root, windowsHide: true });
  await new Promise((ready, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Launcher readiness timeout. ' + output)), 15_000);
    launcher.once('error', error => { clearTimeout(timer); reject(error); });
    launcher.once('exit', code => { clearTimeout(timer); reject(new Error('Launcher exit ' + code + '. ' + output)); });
    launcher.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes(origin) && output.includes('Ctrl+C')) { clearTimeout(timer); ready(); }
    });
    launcher.stderr.on('data', chunk => { output += chunk; });
  });
}

async function createProfile(prefix) {
  const profile = await mkdtemp(join(evidence, prefix + '-profile-'));
  profiles.push(profile);
  return profile;
}

async function openChrome(profile, locale, seed) {
  context = await chromium.launchPersistentContext(profile, {
    executablePath, locale, viewport: { width: 1440, height: 900 },
    args: ['--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-crash-reporter'],
  });
  version = context.browser()?.version() ?? version;
  await context.route(/^https?:\/\//u, async route => {
    const url = route.request().url();
    if (new URL(url).origin === origin) await route.continue();
    else { offOriginRequests.push(url); await route.abort('internetdisconnected'); }
  });
  if (seed) await context.addInitScript(({ progress, workspace, progressKey, workspaceKey }) => {
    if (!localStorage.getItem(progressKey)) localStorage.setItem(progressKey, JSON.stringify(progress));
    if (!localStorage.getItem(workspaceKey)) localStorage.setItem(workspaceKey, JSON.stringify(workspace));
  }, { ...seed, progressKey, workspaceKey });

  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await top(page).waitFor();
  return page;
}

async function closeChrome() {
  if (!context) return;
  await context.close();
  context = undefined;
}

async function languageIs(page, locale) {
  await page.waitForFunction(lang => new RegExp('^' + lang + '(?:-|$)', 'i').test(document.documentElement.lang), locale.lang);
  await button(top(page), locale.learning).waitFor();
}

async function switchHeader(page, locale) {
  const label = isUkrainian(locale.lang) ? 'UA' : 'EN';
  const option = page.locator('header.header').getByText(label, { exact: true });
  await option.click();
  await languageIs(page, locale);
  assert.equal(await option.getAttribute('aria-pressed'), 'true');
}

async function switchSettings(page, current, target) {
  await go(page, current.settings);
  let dialog = page.getByRole('dialog', { name: current.settings, exact: true });
  const field = dialog.getByRole('combobox', { name: isUkrainian(current.lang) ? /мова/iu : /language/iu });
  const options = await field.locator('option').evaluateAll(rows => rows.map(row => ({ value: row.value, text: row.textContent })));
  const localizedTarget = options.find(option => isUkrainian(target.lang)
    ? /^(uk|ua)$|українська|ukrainian/i.test(option.value + ' ' + option.text)
    : /^en$|англійська|english/i.test(option.value + ' ' + option.text));
  assert.ok(localizedTarget, 'Language options are available in Settings.');
  await field.selectOption(localizedTarget.value);
  await languageIs(page, target);
  dialog = page.getByRole('dialog', { name: target.settings, exact: true });
  if (await dialog.isVisible()) await button(dialog, target.close).click();
}

const userNote = 'Моя QA-нотатка — learner note ②';
const learnerDraft = '# Незакінчена чернетка QA\nsubtotal = price * count\n';
const harmlessProbe = 'probe = 13\nprint("exact-runtime-probe", probe)';
const errorProbe = 'numerator = 1\nresult = numerator / 0\nprint(result)';
const officialSolution = first => first.solutions['L01-E06'].answer;

function legacyState(first) {
  // Exactly the pre-localization v1 shape. Dates and user text belong only to this disposable profile.
  const recall = first.tasks.find(exercise => exercise.format === 'recall');
  const codeExercises = first.checkpoint.map(id => first.tasks.find(item => item.id === id)).filter(item => item.format === 'code');
  const allExercises = [...new Map([...first.checkpoint.map(id => [id, first.tasks.find(item => item.id === id)]), [recall.id, recall]]).values()];
  const selected = first.tasks.find(item => item.id === 'L01-E06');
  const day = 86_400_000;
  const stamp = new Date(2025, 0, 2, 12).getTime();
  const attempts = allExercises.map((exercise, index) => ({
    id: exercise.id, lessonId: first.id, skills: [...exercise.skills], family: exercise.family, format: exercise.format,
    correct: true, first: true, hint: 0, revealed: false, reference: false,
    at: stamp + (exercise.id === codeExercises[1]?.id ? day : index),
  }));
  attempts.sort((a, b) => a.at - b.at);
  const skill = selected.skills[0];
  return {
    progress: {
      version: 1, current: { lesson: first.id, activity: 'task:' + selected.id }, diagnostic: true,
      drafts: { [selected.id]: learnerDraft, 'L01/last-exercise': 'task:' + selected.id, 'capstone/expenses': '# збережений проєкт\n' },
      notes: { [first.id]: userNote }, pinned: ['L01:0'], hints: { 'L01-E05': 2 }, revealed: [], consulted: [],
      attempts, reviews: { [skill]: { skill, due: '2025-01-03', interval: 1, avoid: selected.id } }, capstone: {},
    },
    workspace: {
      view: 'learning', sidebarCollapsed: false, expandedLevels: [1, 4], editorFontSize: 16, betterComments: true,
      playground: { code: 'print("playground fixture")\n', stdin: '' }, scrolls: {}, outputs: {},
    },
  };
}

async function failThenPass(page, labels, first) {
  await editor(page).fill('total = price\nprint("wrong answer")');
  await button(firstBench(page), labels.check).click();
  await terminal(page).getByText(labels.failConsole).waitFor();
  await exactText(page.locator('.feedback'), labels.wrong).waitFor();
  await editor(page).fill(officialSolution(first));
  await button(firstBench(page), labels.check).click();
  await terminal(page).getByText(labels.passConsole).waitFor();
  await exactText(page.locator('.feedback'), labels.success).waitFor();
  assert.match(await terminal(page).locator('.stdout').textContent(), /Разом 37\.5\n/u, 'Canonical exercise output remains identical.');
}

async function runProbe(page, labels, source, expected) {
  await editor(page).fill(source);
  await button(firstBench(page), labels.run).click();
  await terminal(page).locator('.stdout').waitFor({ timeout: 28_000 });
  assert.equal(await terminal(page).locator('.stdout').textContent(), expected);
  assert.ok(await terminal(page).getByText(labels.output, { exact: true }).isVisible());
}

async function checkException(page, labels) {
  await editor(page).fill(errorProbe);
  await button(firstBench(page), labels.run).click();
  const trace = terminal(page).locator('.traceback');
  await trace.waitFor();
  const original = await trace.textContent();
  assert.match(original, /Traceback \(most recent call last\):/u);
  assert.match(original, /ZeroDivisionError: division by zero/u);
  assert.equal((await firstBench(page).locator('.cm-line.pm-error-line').textContent()).trim(), 'result = numerator / 0');
  await terminal(page).getByText(labels.exception).waitFor();
  return original;
}

async function checkLocalizedPlayground(page, labels) {
  await go(page, labels.playground);
  await page.getByRole('heading', { level: 1, name: labels.playgroundHeading }).waitFor();
  const source = 'import numpy as np\nprint((np.asarray([1, 2, 3]) * 4).tolist())';
  await runProbe(page, labels, source, '[4, 8, 12]\n');
  await go(page, labels.learning);
}

async function checkLocalizedTeaching(page, first) {
  const grade = first.tasks[4].grade;
  const expected = first.solutions['L01-E05'].answer.map(index => grade.options[index]).join('\n');
  await task(page, 5).click();
  await button(page, 'Next hint').click();
  const hintBox = page.locator('.hint-box');
  await sectionIsEnglish(hintBox);
  await button(page, 'Show solution').click();
  await button(page.getByRole('dialog', { name: 'Reveal the solution?' }), 'Reveal').click();
  const solution = page.locator('.solution-box');
  await solution.waitFor();
  assert.equal(await solution.locator('code').textContent(), expected);
  await sectionIsEnglish(solution);
  await switchHeader(page, ua);
  await solution.waitFor();
  assert.equal(await solution.locator('code').textContent(), expected);
  assert.match(await solution.innerText(), /Розв’язок/u);
  await switchHeader(page, en);
  await solution.waitFor();
  await sectionIsEnglish(solution);
  const finalProject = page.locator('#course-rail .capstone-link');
  await finalProject.click();
  assert.equal((await readProgress(page)).current.lesson, 'capstone');
  assert.equal(await editorSource(page), '# збережений проєкт\n');
  await sectionIsEnglish(page.locator('main'));
  await switchHeader(page, ua);
  assert.equal(await editorSource(page), '# збережений проєкт\n');
  await switchHeader(page, en);
  assert.equal(await editorSource(page), '# збережений проєкт\n');
  mark('Translated hints, worked-solution explanation and capstone workspace preserve canonical code and the existing final-project draft.');
}

async function lessonSweep(page, labels, canonicalTitles) {
  const rail = page.locator('#course-rail');
  assert.equal(await rail.locator('details.chapter').count(), 11);
  const links = rail.locator('button.chapter-link:not(.capstone-link)');
  assert.equal(await links.count(), canonicalTitles.length);
  const localizedTitles = [];
  for (const [index, canonical] of canonicalTitles.entries()) {
    const link = links.nth(index);
    const group = link.locator('xpath=ancestor::details[1]');
    if (await group.getAttribute('open') === null) await group.locator('summary').click();
    await link.click();
    const h1 = page.locator('main h1');
    await h1.waitFor();
    assert.equal(await link.getAttribute('aria-current'), 'page');
    assert.equal((await readProgress(page)).current.lesson, canonical.id);
    const title = (await h1.textContent()).trim();
    const railTitle = (await link.locator('span').nth(1).textContent()).trim();
    assert.equal(title, railTitle, canonical.id + ': rail and lesson agree');
    if (labels === ua) assert.equal(title, canonical.title);
    else assert.doesNotMatch(title, /[\u0400-\u04ff]/u, canonical.id + ': English heading');
    localizedTitles.push(title);
    if (packagedApp) {
      const file = canonical.id.slice(1) + '.json';
      const lesson = await readJSON('content/lessons/' + file);
      const english = labels === en ? await readJSON('content/en/' + file) : undefined;
      await button(page, labels.practice).click();
      assert.equal(await page.locator('.task-list .task-jump').count(), lesson.tasks.length);
      for (const [ordinal, exercise] of lesson.tasks.entries()) {
        await task(page, ordinal + 1).click();
        const expected = english?.exercises[exercise.id].title ?? exercise.title;
        assert.equal(await showActivity(page).textContent(), expected, exercise.id);
      }
      for (const review of lesson.variants) {
        await page.evaluate(({ lessonId, exerciseId, key }) => {
          const progress = JSON.parse(localStorage.getItem(key));
          progress.current = { lesson: lessonId, activity: 'review:' + exerciseId };
          localStorage.setItem(key, JSON.stringify(progress));
        }, { lessonId: lesson.id, exerciseId: review.id, key: progressKey });
        await page.reload({ waitUntil: 'domcontentloaded' });
        const expected = english?.exercises[review.id].title ?? review.title;
        assert.equal(await showActivity(page).textContent(), expected, review.id);
      }
    }
  }
  assert.equal(new Set(localizedTitles).size, canonicalTitles.length);
}

const englishQueries = [
  ['add an element to a list', /append/iu],
  ['get the last element', /negative index/iu],
  ['calculate the total', /sum/iu],
  ['split text into words', /split/iu],
  ['iterate over dictionary keys and values', /items/iu],
];

async function referenceSearch(page, labels, queries) {
  await go(page, labels.reference);
  const dialog = page.getByRole('dialog', { name: labels.referenceHeading });
  const search = dialog.getByRole('searchbox');
  for (const [query, match] of queries) {
    await search.fill(query);
    const results = dialog.locator('.reference').filter({ has: page.getByRole('heading', { name: match }) });
    try { await results.first().waitFor({ timeout: 3000 }); }
    catch (error) {
      throw new Error('Reference query "' + query + '" should resolve to ' + match, { cause: error });
    }
  }
  await button(dialog, labels.close).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function checkLegacy(first, outline) {
  const profile = await createProfile('legacy');
  const seed = legacyState(first);
  let page = await openChrome(profile, 'en-US', seed);
  await languageIs(page, ua);
  assert.equal(await editorSource(page), learnerDraft);
  assert.deepEqual(await readProgress(page), seed.progress);
  const ukTaskTitle = await showActivity(page).textContent();
  await go(page, ua.home);
  const count = page.locator('.home-progress');
  assert.equal(await count.evaluate(node => node.value), 1, 'Seeded lesson is completed.');
  await go(page, ua.learning);
  await runProbe(page, ua, harmlessProbe, 'exact-runtime-probe 13\n');
  await editor(page).fill(learnerDraft);
  const before = await readProgress(page);
  const consoleBefore = (await readWorkspace(page)).outputs['L01-E06'];
  await switchHeader(page, en);
  assert.deepEqual(await readProgress(page), before);
  assert.equal(await editorSource(page), learnerDraft);
  assert.notEqual(await showActivity(page).textContent(), ukTaskTitle);
  assert.equal(await terminal(page).locator('.stdout').textContent(), 'exact-runtime-probe 13\n');
  assert.deepEqual((await readWorkspace(page)).outputs['L01-E06'], consoleBefore);
  await go(page, en.home);
  assert.equal(await count.evaluate(node => node.value), 1, 'Shared completion count persists in English.');
  await go(page, en.learning);
  await button(page, en.notes).click();
  assert.equal(await page.locator('main textarea').inputValue(), userNote);
  await button(page, en.practice).click();
  await task(page, 6).click();
  assert.equal(await editorSource(page), learnerDraft);
  await failThenPass(page, en, first);
  const afterEnglishCheck = await readProgress(page);
  await checkLocalizedPlayground(page, en);
  assert.deepEqual(await readProgress(page), afterEnglishCheck);
  await switchHeader(page, ua);
  assert.deepEqual(await readProgress(page), afterEnglishCheck);
  assert.equal(await editorSource(page), officialSolution(first));
  assert.ok(await terminal(page).getByText(ua.passConsole).isVisible(), 'Latest check remains available and relabels in Ukrainian.');
  assert.ok(await exactText(page.locator('.feedback'), ua.success).isVisible(), 'Latest mentor assessment is relabeled, not lost.');
  await failThenPass(page, ua, first);

  await checkLocalizedPlayground(page, ua);
  const ukrainianError = await checkException(page, ua);
  const progressBeforeErrorSwitch = await readProgress(page);
  await switchSettings(page, ua, en);
  assert.equal(await terminal(page).locator('.traceback').textContent(), ukrainianError);
  assert.deepEqual(await readProgress(page), progressBeforeErrorSwitch);
  const englishError = await checkException(page, en);
  assert.equal(englishError, ukrainianError, 'Original Python diagnostic remains byte-for-byte identical.');
  await closeChrome();
  page = await openChrome(profile, 'uk-UA');
  await languageIs(page, en);
  assert.deepEqual(await readProgress(page), progressBeforeErrorSwitch);
  assert.equal(await editorSource(page), errorProbe);
  assert.equal(await terminal(page).locator('.traceback').textContent(), englishError);
  mark('Legacy browser defaults Ukrainian; header and settings switch instantly and persist across restart. Shared completion, reviews, notes, attempts, draft, source and console survive.');
  mark('Code, NumPy Playground and wrong/correct grading run offline in both languages; original traceback is unchanged and learner line is highlighted.');

  await checkLocalizedTeaching(page, first);
  await lessonSweep(page, en, outline);
  await switchHeader(page, ua);
  await lessonSweep(page, ua, outline);
  await layout(page, 390, 844);
  await layout(page, 1280, 720);
  await layout(page, 1440, 900);
  mark('All 30 lessons open in each locale across 11 levels and the Ukrainian lesson fits narrow and compact desktop viewports.');
  if (packagedApp) mark('All 240 scored exercises and 60 review variants open in both languages from the extracted Windows archive.');
  await referenceSearch(page, ua, [['остача', /%|остача/iu], ['append', /append/iu]]);
  await switchHeader(page, en);
  await referenceSearch(page, en, englishQueries);
  mark('All five natural English reference queries and representative Ukrainian searches return their expected entries.');
  await closeChrome();
}

function colorChannels(color) { return (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number); }
async function layout(page, width, height) {
  await page.setViewportSize({ width, height });
  const metrics = await page.evaluate(() => {
    const header = document.querySelector('.header');
    const main = document.querySelector('main');
    return { viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
      header: header?.getBoundingClientRect().right, main: main?.getBoundingClientRect().right };
  });
  assert.ok(metrics.documentWidth <= metrics.viewport, JSON.stringify(metrics));
  assert.ok(metrics.header <= metrics.viewport && metrics.main <= metrics.viewport, JSON.stringify(metrics));
}

async function sectionIsEnglish(section, exclusions = '') {
  const unexpected = await section.evaluate((element, selectors) => {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('[hidden], code, .cm-content, .terminal pre, textarea' + (selectors ? ', ' + selectors : '')).forEach(node => node.remove());
    return copy.textContent.match(/[\u0400-\u04ff]/u) ? copy.textContent : null;
  }, exclusions);
  assert.equal(unexpected, null, 'English interface should not display untranslated Ukrainian prose.');
}

async function screenshot(page, file, { width = 1440, height = 900, language = 'en' } = {}) {
  await layout(page, width, height);
  await page.evaluate(() => window.scrollTo(0, 0));
  const forbiddenHelpers = page.locator('main > article > .lesson-masthead');
  if (language === 'en' && await forbiddenHelpers.count()) {
    assert.doesNotMatch(await forbiddenHelpers.first().innerText(), /[\u0400-\u04ff]/u, 'English lesson header is localized.');
  }
  const directory = language === 'en' ? screenshotsDir : dirname(screenshotsDir);
  await page.screenshot({ path: join(directory, file), caret: 'hide', animations: 'disabled' });
  screenshots.push({ file: 'screenshots/' + (language === 'en' ? 'en/' : '') + file, width, height });
}

async function cleanUkrainianDemo(first) {
  const ukProfile = await createProfile('ukrainian');
  const page = await openChrome(ukProfile, 'uk-UA');
  await languageIs(page, ua);
  assert.equal(await readProgress(page), null);
  await go(page, ua.learning);
  await button(page, ua.practice).click();
  await task(page, 6).click();
  await editor(page).fill(officialSolution(first));
  await button(firstBench(page), ua.check).click();
  await terminal(page).getByText(ua.passConsole).waitFor();
  await exactText(page.locator('.feedback'), ua.success).waitFor();
  await screenshot(page, 'successful-assessment.png', { language: 'uk' });
  await editor(page).fill(errorProbe);
  await button(firstBench(page), ua.check).click();
  await terminal(page).locator('.traceback').waitFor();
  await exactText(page.locator('.feedback'), ua.wrong).waitFor();
  await exactText(terminal(page), 'Дільник дорівнює нулю. Перевір його значення перед діленням.').waitFor();
  assert.match(await terminal(page).locator('.traceback').textContent(), /ZeroDivisionError: division by zero/u);
  await screenshot(page, 'python-exception.png', { width: 1440, height: 1040, language: 'uk' });
  await closeChrome();
  mark('Two Ukrainian README previews show actual successful grading and the original Python exception with Ukrainian guidance.');
}

async function cleanDemo(first) {
  const enProfile = await createProfile('english');
  const page = await openChrome(enProfile, 'fr-CA');
  await languageIs(page, en);
  assert.equal(await readProgress(page), null);
  assert.equal(await page.locator('.home-progress').evaluate(node => node.value), 0);
  const dark = colorChannels(await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor)).every(n => n < 50);
  assert.equal(dark, true, 'Dark visual system remains active.');
  await sectionIsEnglish(top(page));
  await sectionIsEnglish(page.locator('main .home'), '.language-switch');
  for (const size of [[1920, 1080], [1280, 720], [390, 844]]) await layout(page, ...size);
  await screenshot(page, '01-home.png', { width: 1440, height: 1024 });

  await go(page, en.learning);
  await page.locator('main h1').waitFor();
  assert.doesNotMatch(await page.locator('main h1').textContent(), /[\u0400-\u04ff]/u);
  await sectionIsEnglish(page.locator('#course-rail'));
  await sectionIsEnglish(page.locator('main .lesson-masthead'));
  await screenshot(page, '02-lesson.png');
  await button(page, en.practice).click();
  await task(page, 6).click();
  await editor(page).fill(officialSolution(first));
  await editor(page).locator('.pm-python-builtin').first().waitFor();
  assert.ok(await firstBench(page).locator('.cm-lineNumbers').count(), 'CodeMirror gutter remains visible.');
  await screenshot(page, '03-exercise.png');
  await button(firstBench(page), en.check).click();
  await terminal(page).getByText(en.passConsole).waitFor();
  await exactText(page.locator('.feedback'), en.success).waitFor();
  await screenshot(page, '04-assessment.png');
  await editor(page).fill(errorProbe);
  await button(firstBench(page), en.check).click();
  await terminal(page).locator('.traceback').waitFor();
  await exactText(page.locator('.feedback'), en.wrong).waitFor();
  await exactText(page.locator('.feedback'), 'The console shows the original Python message.').waitFor();
  await exactText(terminal(page), 'The denominator is zero. Check its value before dividing.').waitFor();
  assert.match(await terminal(page).locator('.traceback').textContent(), /ZeroDivisionError: division by zero/u);
  assert.doesNotMatch(await page.locator('.feedback .callout.error').innerText(), /[\u0400-\u04ff]/u);
  await screenshot(page, '05-exception.png', { width: 1440, height: 1040 });
  await go(page, en.reference);
  const reference = page.getByRole('dialog', { name: en.referenceHeading });
  await reference.getByRole('searchbox').fill('add an element to a list');
  await reference.getByRole('heading', { name: /append/iu }).first().waitFor();
  await sectionIsEnglish(reference);
  await screenshot(page, '06-reference.png');
  mark('Fresh Ukrainian and non-Ukrainian locale defaults verified. Dark layout fits 1920, 1440, 1280 and 390 pixels; six real English screenshots use a clean browser profile.');
  await closeChrome();
}

try {
  await launch();
  const first = await readJSON('content/lessons/01.json');
  const outline = await readJSON('course/curriculum.json');
  const failures = [];
  const onlyUkrainian = process.argv.includes('--ukrainian-screenshots');
  const checks = onlyUkrainian
    ? [() => cleanUkrainianDemo(first)]
    : [() => checkLegacy(first, outline), () => cleanUkrainianDemo(first), () => cleanDemo(first)];
  for (const check of checks) {
    try { await check(); }
    catch (error) {
      failures.push(error);
      await closeChrome();
    }
  }
  if (failures.length) throw new AggregateError(failures, failures.map(error => error.message).join('\n'));
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(offOriginRequests, []);
  mark('No browser errors or outgoing HTTP(S) requests while serving the built Windows application.');
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  throw error;
} finally {
  await closeChrome().catch(() => {});
  if (launcher?.pid) {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/PID', String(launcher.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      await new Promise(done => { killer.once('error', done); killer.once('exit', done); });
    } else launcher.kill();
  }
  for (const profile of profiles) {
    assert.ok(resolve(profile).startsWith(resolve(evidence) + sep));
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
  const resultFile = packagedApp ? 'portable-browser-results.json'
    : process.argv.includes('--ukrainian-screenshots') ? 'ukrainian-screenshots-results.json' : 'browser-results.json';
  await writeFile(join(evidence, resultFile),
    JSON.stringify({ version, origin, passed, screenshots, browserErrors, offOriginRequests, failure }, null, 2) + '\n');
}
