import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = 'http://127.0.0.1:' + (process.env.PYMASTER_QA_PORT ?? '4175');
const evidence = join(root, 'test-results', 'editor');
const chrome = [
  process.env.PYMASTER_CHROME,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find(path => path && existsSync(path));
assert.ok(chrome, 'Set PYMASTER_CHROME to a Chromium executable.');
const baseline = process.argv.includes('--baseline');
const phase = baseline ? 'before' : 'after';
const browserErrors = [];
const blocked = [];
const passed = [];
const screenshots = [];
await mkdir(evidence, { recursive: true });
const profile = await mkdtemp(join(evidence, 'chrome-profile-'));
let launcher;
let context;
let version;
let failure;

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const byTask = (page, n) => page.getByRole('button', { name: new RegExp('^Вправа ' + n + ' —') });
const text = (scope, match) => scope.getByText(match, { exact: false }).first();
function mark(message) { passed.push(message); console.log('PASS ' + message); }

async function startLauncher() {
  const command = process.platform === 'win32' ? 'cmd.exe' : process.execPath;
  const args = process.platform === 'win32' ? ['/d', '/c', 'Start-PyMaster.cmd'] : ['scripts/serve.mjs'];
  launcher = spawn(command, args, { cwd: root, env: { ...process.env, PYMASTER_NO_OPEN: '1' }, windowsHide: true });
  const ready = await new Promise((done, fail) => {
    let output = '';
    const timer = setTimeout(() => fail(new Error('Launcher readiness timeout: ' + output)), 12_000);
    launcher.once('error', error => { clearTimeout(timer); fail(error); });
    launcher.once('exit', code => { clearTimeout(timer); fail(new Error('Launcher exit ' + code + '. ' + output)); });
    launcher.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('Ctrl+C')) { clearTimeout(timer); done(output); }
    });
    launcher.stderr.on('data', chunk => { output += chunk; });
  });
  assert.ok(ready.includes(base), 'Launcher URL must match the test origin.');
}

async function openChrome(viewport = { width: 1440, height: 900 }) {
  context = await chromium.launchPersistentContext(profile, {
    locale: 'uk-UA',
    executablePath: chrome, viewport, acceptDownloads: true,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: ['--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-crash-reporter'],
  });
  version = context.browser()?.version() ?? version;
  await context.route(/^https?:\/\//, async route => {
    const url = route.request().url();
    if (new URL(url).origin === base) await route.continue();
    else { blocked.push(url); await route.abort('internetdisconnected'); }
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
  await page.goto(base);
  return page;
}

async function capture(page, name, viewport) {
  if (viewport) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  const metrics = await page.evaluate(() => ({
    cssWidth: window.innerWidth, docWidth: document.documentElement.scrollWidth,
    height: window.innerHeight, devicePixelRatio: window.devicePixelRatio,
  }));
  assert.ok(metrics.docWidth <= metrics.cssWidth, name + ': no horizontal overflow ' + JSON.stringify(metrics));
  const filename = phase + '-' + name + '.png';
  await page.screenshot({ path: join(evidence, filename), animations: 'disabled', caret: 'hide' });
  screenshots.push({ filename, ...metrics });
}

async function baselineView(page) {
  await page.getByRole('heading', { level: 1, name: 'Змінні та виконання коду' }).waitFor();
  await capture(page, '01-entry-lesson-1440x900');
  const rail = page.locator('.course-rail, .rail, .sidebar').first();
  await rail.waitFor();
  await rail.screenshot({ path: join(evidence, 'before-02-course-rail.png'), animations: 'disabled' });
  screenshots.push({ filename: 'before-02-course-rail.png', capture: 'element' });

  await button(page, 'Практика').click();
  await byTask(page, 6).click();
  const bench = page.locator('.workbench').first();
  await bench.locator('.cm-content').fill('total = price * count\nprint("Разом", total)');
  await capture(page, '03-code-editor-1440x900', { width: 1440, height: 900 });

  await button(bench, 'Запустити').click();
  assert.match(await bench.locator('.stdout').textContent({ timeout: 24_000 }), /Разом /);
  await capture(page, '04-console-1440x900');
  await button(page, 'Довідник').click();
  const reference = page.getByRole('dialog', { name: 'Довідник' });
  await reference.getByRole('searchbox').fill('print');
  await reference.locator('.reference').first().waitFor();
  await capture(page, '05-reference-1440x900');
  mark('Baseline release launched from Start-PyMaster.cmd; entry lesson, rail, code editor, verified Python console and reference captured. The release has no Home.');
}

const progressKey = 'pymaster.progress.v1';
const fixtureCode = 'total = price * count\nprint("Разом", total)\n# збережена чернетка';
const lessonTitle = 'Змінні та виконання коду';
const menu = page => page.getByRole('navigation', { name: 'Головне меню' });
const go = (page, label) => button(menu(page), label);
const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true });
const course = page => page.getByRole('navigation', { name: 'Зміст курсу' });
const codeText = async editor => (await editor.locator('.cm-line').allTextContents()).join('\n');
const progress = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), progressKey);
const firstBench = page => page.locator('.workbench').first();
const run = scope => button(scope, 'Запустити').click();
const workbenchOutput = scope => scope.locator('.terminal .stdout');
const waitFor = (scope, label) => text(scope, label).waitFor({ timeout: 24_000 });
const keyboardModifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const redoShortcut = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y';
const viewport = (width, height) => ({ width, height });

async function legacyFixture(page, lesson) {
  const seen = lesson.tasks[3];
  const current = lesson.tasks[5];
  const reviewSkill = seen.skills[0];
  const fixture = {
    version: 1, current: { lesson: lesson.id, activity: 'task:' + current.id },
    diagnostic: true, drafts: { [current.id]: fixtureCode }, notes: { [lesson.id]: 'Моя збережена нотатка' },
    pinned: [], hints: { [seen.id]: 2 }, revealed: [], consulted: [],
    attempts: [{
      id: seen.id, lessonId: lesson.id, skills: seen.skills, family: seen.family, format: seen.format,
      correct: false, first: true, hint: 2, revealed: false, reference: false,
      at: new Date(2025, 0, 2, 12).getTime(),
    }],
    reviews: { [reviewSkill]: { skill: reviewSkill, due: '2025-01-02', interval: 0, avoid: seen.id, retry: true } },
    capstone: {},
  };
  await page.evaluate(([key, data]) => localStorage.setItem(key, JSON.stringify(data)), [progressKey, fixture]);
  return fixture;
}

async function railCapture(page) {
  const filename = phase + '-03-course-rail.png';
  await course(page).screenshot({ path: join(evidence, filename), animations: 'disabled' });
  screenshots.push({ filename, capture: 'element' });
}

async function checkHomeAndRail(page, lesson, outline) {
  await heading(page, 'Програмуй на Python').waitFor();
  assert.equal(await progress(page), null, 'An empty profile does not invent learning progress.');
  for (const label of ['Головна', 'Навчання', 'Довідник', 'Пісочниця', 'Налаштування']) await go(page, label).waitFor();
  assert.equal(await page.locator('.learning-path').count(), 1);
  for (const level of ['Перші кроки', 'Самостійна розробка']) await waitFor(page.locator('.learning-path'), level);
  assert.equal(await course(page).isVisible(), false, 'The course rail belongs to the learning workspace only.');
  const background = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
  assert.ok((background.match(/\d+/g) ?? []).slice(0, 3).map(Number).every(channel => channel < 60), 'Page background is dark: ' + background);
  await capture(page, '01-home-1920x1080', viewport(1920, 1080));
  await button(page, 'Почати навчання').click();
  await heading(page, lessonTitle).waitFor();
  await capture(page, '02-lesson-1440x900', viewport(1440, 900));
  await railCapture(page);
  await button(page, 'Почати з пояснення').click();

  const rail = course(page);
  assert.equal(await rail.locator('details').count(), 11, 'The sidebar retains all eleven levels.');
  for (const { title } of outline) assert.equal(await rail.locator('.chapter-link').filter({ hasText: title }).count(), 1, title);
  const toggle = button(page, 'Зміст');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await toggle.click();
  assert.equal(await rail.isVisible(), false);
  await page.reload();
  await heading(page, lessonTitle).waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Sidebar collapse survives reload.');
  await toggle.click();
  const nextLevel = rail.locator('details').nth(1);
  if (await nextLevel.getAttribute('open') === null) await nextLevel.locator('summary').click();
  assert.notEqual(await nextLevel.getAttribute('open'), null);
  await go(page, 'Головна').click();
  await button(page, 'Продовжити навчання').click();
  assert.notEqual(await nextLevel.getAttribute('open'), null, 'Expanded levels survive navigation.');
  await page.reload();
  await heading(page, lessonTitle).waitFor();
  assert.notEqual(await nextLevel.getAttribute('open'), null, 'Expanded levels survive reload.');
  const largeMenu = go(page, 'Головна');
  await largeMenu.focus();
  assert.equal(await largeMenu.evaluate(element => document.activeElement === element), true);
  mark('Cold Home, primary navigation, dark reading surface, eleven sidebar levels, 30 lessons, saved collapse and chapter expansion.');

  await go(page, 'Головна').click();
  const fixture = await legacyFixture(page, lesson);
  await page.reload();
  await heading(page, 'Програмуй на Python').waitFor();
  await waitFor(page.locator('.resume-panel'), lessonTitle);
  await waitFor(page, /повтор/i);
  await button(page, 'Продовжити навчання').click();
  const task = lesson.tasks[5];
  await page.getByRole('heading', { name: task.title, exact: true }).waitFor();
  assert.equal(await codeText(firstBench(page)), fixtureCode, 'Legacy draft is restored rather than overwritten by editor initialization.');
  assert.deepEqual((await progress(page)).current, fixture.current);
  assert.deepEqual((await progress(page)).attempts, fixture.attempts);
  assert.deepEqual((await progress(page)).reviews, fixture.reviews);
  assert.deepEqual((await progress(page)).hints, fixture.hints);
  await button(page, 'Нотатки').click();
  assert.equal(await page.getByRole('textbox', { name: 'Запис для себе' }).inputValue(), fixture.notes.L01);
  await button(page, 'Пояснення').click();
  await page.evaluate(() => window.scrollTo(0, 460));
  const scroll = await page.evaluate(() => window.scrollY);
  assert.ok(scroll >= 400, 'A real nonzero reading position was selected.');
  await go(page, 'Головна').click();
  await button(page, 'Продовжити навчання').click();
  await page.waitForFunction(y => Math.abs(window.scrollY - y) <= 4, scroll);
  await page.reload();
  await heading(page, lessonTitle).waitFor();
  await page.waitForFunction(y => Math.abs(window.scrollY - y) <= 4, scroll);
  mark('Legacy v1 drafts, notes, attempts, hints and due reviews survive; Home resumes the exact exercise and theory reading offset after reload.');
}

async function checkEditor(page, lesson) {
  await button(page, 'Практика').click();
  await byTask(page, 6).click();
  const bench = firstBench(page);
  const editor = bench.locator('.cm-content');
  const label = lesson.tasks[5].title;
  await page.getByRole('heading', { name: label, exact: true }).waitFor();
  await capture(page, '04-coding-exercise-1280x720', viewport(1280, 720));

  await editor.fill('');
  await editor.press('i');
  await editor.press('f');
  await page.keyboard.type(' True:');
  await editor.press('Enter');
  await page.keyboard.type('pass');
  assert.equal(await codeText(bench), 'if True:\n    pass', 'Auto-indent activates with ordinary typing.');
  await editor.press('Tab');
  assert.equal(await editor.evaluate(element => document.activeElement === element), true);
  assert.equal(await codeText(bench), 'if True:\n        pass', 'Tab indents by four spaces.');
  await editor.press('Shift+Tab');
  assert.equal(await codeText(bench), 'if True:\n    pass', 'Shift+Tab reverses indentation.');
  await editor.press('Escape');
  await editor.press('Tab');
  assert.equal(await editor.evaluate(element => document.activeElement !== element), true, 'Escape then Tab leaves the editor.');
  await editor.focus();
  await editor.press(keyboardModifier + '+End');
  await editor.press('End');
  await editor.press('Enter');
  await page.keyboard.type('checkpoint');
  await editor.press(keyboardModifier + '+z');
  assert.doesNotMatch(await codeText(bench), /checkpoint/, 'Undo removes the typed token.');
  await editor.press(redoShortcut);
  assert.match(await codeText(bench), /checkpoint/, 'Redo restores the typed token.');

  const clipboardCode = 'print("paste-ready")\nprint(42)';
  await page.evaluate(value => navigator.clipboard.writeText(value), clipboardCode);
  await editor.press(keyboardModifier + '+a');
  await editor.press(keyboardModifier + '+v');
  assert.equal(await codeText(bench), clipboardCode, 'Native shortcut pastes selected text without modification.');
  await editor.press(keyboardModifier + '+a');
  await editor.press(keyboardModifier + '+c');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), clipboardCode, 'Native copy returns exact source.');
  await editor.fill('call');
  await editor.press('End');
  await page.keyboard.type('(');
  assert.equal(await codeText(bench), 'call()', 'Typing ( automatically closes the pair.');
  await editor.fill('name = ');
  await editor.press('End');
  await page.keyboard.type('"');
  assert.equal(await codeText(bench), 'name = ""', 'Typing a quote automatically closes the string.');
  assert.ok(await bench.locator('.cm-lineNumbers').count());
  assert.ok(await bench.locator('.cm-foldGutter').count());
  assert.ok(await bench.locator('.cm-activeLine').count());

  const syntaxProbe = [
    'def label(value):',
    '    if value:',
    '        for count in range(2):',
    '            if count:',
    '                return print("# ! рядок", [1, {"k": (2, None)}])',
    '    # ! попередження',
    '    # ? питання',
    '    # TODO: завдання',
    '    # * важливе',
    '    # звичайний коментар',
  ].join('\n');
  await editor.fill(syntaxProbe);
  await editor.press(keyboardModifier + '+Home');
  for (let i = 0; i < 4; ++i) await editor.press('ArrowDown');
  await editor.press('End');
  for (const [suffix, value] of [['alert', '# ! попередження'], ['question', '# ? питання'], ['todo', '# TODO: завдання'], ['important', '# * важливе']]) {
    assert.equal(await bench.locator('.pm-python-comment-' + suffix).textContent(), value);
  }
  for (const suffix of ['control', 'builtin', 'parameter']) assert.ok(await bench.locator('.pm-python-' + suffix).count(), suffix);
  for (let depth = 0; depth < 4; ++depth) assert.ok(await bench.locator('.pm-indent-' + depth).count(), 'indent palette ' + depth);
  assert.ok(await bench.locator('.pm-indent-active').count(), 'Current indentation scope is highlighted.');
  for (let depth = 0; depth < 3; ++depth) {
    const tokens = (await bench.locator('.pm-bracket-' + depth).allTextContents()).map(token => token.trim());
    assert.ok(tokens.length >= 2 && tokens.length % 2 === 0, 'Balanced pairs for bracket level ' + depth);
  }
  assert.ok(await bench.locator('.pm-bracket-active').count() >= 2, 'Nearest bracket pair has matching highlights.');
  await capture(page, '05-dark-editor-decorations-1440x900', viewport(1440, 900));
  assert.equal(await codeText(bench), syntaxProbe, 'Syntax classes did not modify learner source.');
  const folds = bench.locator('.cm-foldGutter');
  await folds.locator('[title="Згорнути блок"]:visible').first().click();
  assert.equal(await bench.locator('.cm-foldPlaceholder').count(), 1);
  await folds.locator('[title="Розгорнути блок"]:visible').first().click();
  assert.equal(await codeText(bench), syntaxProbe, 'Folding preserved the editor source.');

  await editor.fill('if True:\n\tprint("    # ! не коментар")');
  assert.ok(await bench.locator('.pm-indent-0').count(), 'Tab indentation has a visible guide.');
  assert.equal(await bench.locator('.pm-python-comment-alert').count(), 0, 'A matching marker inside a string stays a string.');
  await editor.fill('value = ([{"a":');
  assert.ok(await bench.locator('.pm-bracket-unmatched').count() >= 1, 'Incomplete mixed nesting is represented.');
  assert.equal(await codeText(bench), 'value = ([{"a":');

  await button(bench, 'На весь екран').click();
  const exit = button(page, 'Вийти з повноекранного режиму');
  await exit.waitFor();
  const box = await bench.boundingBox();
  assert.ok(box && box.width > 1_100 && box.height > 650, 'Fullscreen visibly enlarges the editor.');
  await exit.click();
  await exit.waitFor({ state: 'hidden' });
  assert.equal(await codeText(bench), 'value = ([{"a":');
  mark('Direct typing, indentation, keyboard escape, undo/redo, exact clipboard, autoclose, lines/folding, token decorations, mixed brackets and fullscreen.');
}

async function checkPreferences(page) {
  const open = () => go(page, 'Налаштування').click();
  const settings = page.getByRole('dialog', { name: 'Налаштування' });
  const fontSize = settings.getByRole('combobox', { name: 'Розмір шрифту редактора' });
  const improved = settings.getByRole('checkbox', { name: 'Покращені коментарі' });
  const bench = firstBench(page);
  const size = () => bench.locator('.cm-content').evaluate(element => getComputedStyle(element).fontSize);
  const before = await size();
  await open();
  const choices = await fontSize.locator('option').evaluateAll(options => options.map(option => option.value));
  const target = choices.findLast(value => value !== parseFloat(before).toString());
  assert.ok(target, 'Editor size has multiple choices.');
  await fontSize.selectOption(target);
  await improved.uncheck();
  await button(settings, 'Закрити').click();
  const editor = bench.locator('.cm-content');
  await editor.fill('# ! попередження\nprint("hello")');
  assert.notEqual(await size(), before);
  assert.equal(await bench.locator('.pm-python-comment-alert').count(), 0);

  await page.reload();
  await bench.waitFor();
  await open();
  assert.equal(await fontSize.inputValue(), target);
  assert.equal(await improved.isChecked(), false);
  await improved.check();
  await button(settings, 'Закрити').click();
  assert.equal(await bench.locator('.pm-python-comment-alert').textContent(), '# ! попередження');
  mark('Editor font size and Better Comments preferences update live and persist without resetting the draft.');
}

async function checkPythonAndPanels(page, lesson) {
  const bench = firstBench(page);
  const editor = bench.locator('.cm-content');
  await editor.fill('first = 1\nsecond = 1 / 0\nprint(first + second)');
  await run(bench);
  await waitFor(bench.locator('.terminal'), 'ZeroDivisionError');
  assert.match(await bench.locator('.traceback').textContent(), /ZeroDivisionError[\s\S]*division by zero/u);
  assert.equal((await bench.locator('.cm-line.pm-error-line').textContent())?.trim(), 'second = 1 / 0', 'Expected-case setup does not offset the highlighted source line.');
  await capture(page, '06-python-console-1440x900', viewport(1440, 900));
  await editor.fill('first = 1\nif True print(first)');
  await run(bench);
  await waitFor(bench.locator('.terminal'), 'SyntaxError');
  assert.match(await bench.locator('.traceback').textContent(), /SyntaxError/u);
  assert.equal((await bench.locator('.cm-line.pm-error-line').textContent())?.trim(), 'if True print(first)');

  await editor.fill('print(999)');
  await button(bench, 'Перевірити').click();
  await waitFor(page.locator('.feedback'), 'Потрібно виправити відповідь');
  await waitFor(page.locator('.feedback'), 'Очікували');
  await editor.fill(lesson.solutions['L01-E06'].answer);
  await button(bench, 'Перевірити').click();
  await waitFor(page.locator('.feedback'), 'Перевірку пройдено');

  await editor.fill('probe = 13\nprint("console-marker", probe)');
  await run(bench);
  assert.equal(await workbenchOutput(bench).textContent({ timeout: 24_000 }), 'console-marker 13\n');
  await go(page, 'Головна').click();
  await button(page, 'Продовжити навчання').click();
  assert.equal(await workbenchOutput(bench).textContent(), 'console-marker 13\n');
  await page.reload();
  await bench.waitFor();
  assert.equal(await workbenchOutput(bench).textContent(), 'console-marker 13\n');
  assert.equal(await codeText(bench), 'probe = 13\nprint("console-marker", probe)');

  await go(page, 'Довідник').click();
  const reference = page.getByRole('dialog', { name: 'Довідник' });
  await reference.getByRole('searchbox').fill('print');
  await reference.locator('code.pm-python-code').first().waitFor();
  await capture(page, '07-reference-1440x900', viewport(1440, 900));
  await page.keyboard.press('Escape');
  await reference.waitFor({ state: 'hidden' });
  assert.equal(await workbenchOutput(bench).textContent(), 'console-marker 13\n');
  await byTask(page, 5).click();
  await button(page, 'Показати розв’язок').click();
  await button(page.getByRole('dialog', { name: 'Відкрити розв’язок?' }), 'Відкрити').click();
  const worked = page.locator('.solution-box code.pm-python-code');
  const order = lesson.solutions['L01-E05'].answer;
  assert.equal(await worked.textContent(), order.map(index => lesson.tasks[4].grade.options[index]).join('\n'));
  await byTask(page, 6).click();
  mark('Run vs. Check, wrong/correct real grading, exact Python tracebacks and source lines, console persistence, plus highlighted reference and worked solution.');
}

async function checkPlayground(page) {
  await go(page, 'Пісочниця').click();
  await heading(page, 'Пісочниця Python').waitFor();
  const bench = firstBench(page);
  const editor = bench.locator('.cm-content');
  const input = page.getByRole('textbox', { name: 'Вхідні дані Python' });
  const source = 'import numpy as np\nname = input()\nprint(name, (np.array([1, 2]) + 5).tolist())';
  await editor.fill(source);
  await input.fill('QA');
  const wheel = page.waitForResponse(response => response.url().endsWith('.whl') && response.status() === 200);
  await run(bench);
  await wheel;
  assert.equal(await workbenchOutput(bench).textContent({ timeout:24_000 }), 'QA [6, 7]\n');
  await capture(page, '08-playground-1920x1080', viewport(1920, 1080));
  await go(page, 'Головна').click();
  await button(page, 'Продовжити навчання').click();
  assert.equal(await workbenchOutput(firstBench(page)).textContent(), 'console-marker 13\n', 'Playground output is stored independently from the lesson.');
  await go(page, 'Пісочниця').click();
  assert.equal(await codeText(bench), source);
  assert.equal(await input.inputValue(), 'QA');
  assert.equal(await workbenchOutput(bench).textContent(), 'QA [6, 7]\n');

  await editor.fill('while True:\n    pass');
  await run(bench);
  await waitFor(bench.locator('.terminal'), /час виконання/iu);
  await run(bench);
  await button(bench, 'Зупинити').click();
  await waitFor(bench.locator('.terminal'), 'Виконання зупинено');
  await editor.fill('print("послідовне відновлення")');
  await editor.press(keyboardModifier + '+Enter');
  assert.equal(await workbenchOutput(bench).textContent({ timeout:24_000 }), 'послідовне відновлення\n');
  mark('Playground drafts, output and stdin are separate; offline NumPy runs, Stop and timeout recover, and Ctrl+Enter runs code.');
}

async function checkAllLessons(page, first, outline) {
  await go(page, 'Навчання').click();
  const rail = course(page);
  for (const { title, id } of outline) {
    const link = rail.locator('button.chapter-link').filter({ hasText: title });
    const level = link.locator('xpath=ancestor::details[1]');
    if (await level.getAttribute('open') === null) await level.locator('summary').click();
    await link.click();
    await heading(page, title).waitFor();
    assert.equal(await link.getAttribute('aria-current'), 'page', 'Sidebar marks ' + id + ' active.');
  }
  await waitFor(page.getByRole('main'), 'Попередній перегляд');
  await button(page, 'Практика').click();
  await byTask(page, 6).click();
  const lesson30 = JSON.parse(await readFile(join(root, 'content', 'lessons', '30.json'), 'utf8'));
  const bench = firstBench(page);
  await bench.locator('.cm-content').fill(lesson30.solutions['L30-E06'].answer);
  await button(bench, 'Перевірити').click();
  await waitFor(page.locator('.feedback'), 'Перевірку пройдено');
  assert.equal((await progress(page)).attempts.some(attempt => attempt.lessonId === 'L30'), false);
  await rail.locator('.chapter-link').filter({ hasText: first.title }).click();
  await button(page, 'Практика').click();
  await byTask(page, 6).click();
  mark('Navigated to every lesson through the sidebar; a correct L30 preview retains feedback without awarding mastery.');
}

async function checkResponsive(page) {
  await go(page, 'Навчання').click();
  await capture(page, '09-learning-390x844', viewport(390, 844));
  for (const width of [390, 320]) {
    await page.setViewportSize(viewport(width, 844));
    const menuFits = await go(page, 'Налаштування').evaluate(control => {
      const box = control.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth && box.bottom <= control.closest('header').getBoundingClientRect().bottom;
    });
    assert.ok(menuFits, 'All top navigation is visible at ' + width + ' CSS pixels.');
  }
  await page.setViewportSize(viewport(390, 844));
  const toggle = button(page, 'Зміст');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await toggle.evaluate(button => document.activeElement === button), true, 'Course rail keyboard control returns focus.');
  await page.setViewportSize(viewport(1440, 900));
  const ratio = await page.evaluate(() => devicePixelRatio);
  await context.close();
  const prefsFile = join(profile, 'Default', 'Preferences');
  const preferences = JSON.parse(await readFile(prefsFile, 'utf8'));
  preferences.partition ??= {};
  preferences.partition.default_zoom_level = { x: Math.log(1.25) / Math.log(1.2) };
  await writeFile(prefsFile, JSON.stringify(preferences));
  page = await openChrome(viewport(1440, 900));
  await page.waitForFunction(original => Math.abs(devicePixelRatio / original - 1.25) < .01, ratio);
  assert.equal(await page.evaluate(() => window.innerWidth), 1152);
  await heading(page, lessonTitle).waitFor();
  await capture(page, '10-native-chromium-zoom-125-percent');
  await go(page, 'Пісочниця').click();
  const playground = firstBench(page);
  assert.equal(await workbenchOutput(playground).textContent(), 'послідовне відновлення\n');
  assert.equal(await codeText(playground), 'print("послідовне відновлення")');
  assert.equal(await page.getByRole('textbox', { name: 'Вхідні дані Python' }).inputValue(), 'QA');
  mark('Real viewport checks at 1920, 1440, 1280 and narrow width, plus native Chromium 125% zoom. No horizontal overflow.');
}

async function upgradedView(page) {
  const lesson = JSON.parse(await readFile(join(root, 'content', 'lessons', '01.json'), 'utf8'));
  const outline = JSON.parse(await readFile(join(root, 'course', 'curriculum.json'), 'utf8'));
  await checkHomeAndRail(page, lesson, outline);
  await checkEditor(page, lesson);
  await checkPreferences(page);
  await checkPythonAndPanels(page, lesson);
  await checkPlayground(page);
  await checkAllLessons(page, lesson, outline);
  await checkResponsive(page);
}

try {
  await startLauncher();
  const page = await openChrome();
  if (baseline) await baselineView(page);
  else await upgradedView(page);
  assert.deepEqual(browserErrors, []);
  assert.deepEqual(blocked, []);
  mark('No page errors or outgoing HTTP(S) requests.');
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  throw error;
} finally {
  await context?.close().catch(() => {});
  if (launcher?.pid) {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/PID', String(launcher.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      await new Promise(done => { killer.once('error', done); killer.once('exit', done); });
    } else launcher.kill();
  }
  const target = resolve(profile);
  assert.ok(target.startsWith(resolve(evidence) + sep + 'chrome-profile-'));
  await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  await writeFile(join(evidence, phase + '-browser-results.json'), JSON.stringify({ version, passed, screenshots, browserErrors, blocked, failure }, null, 2) + '\n');
}
