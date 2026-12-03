import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = 'http://127.0.0.1:' + (process.env.PYMASTER_QA_PORT ?? '4175');
const qa = join(root, 'test-results', 'browser');
const key = 'pymaster.progress.v1';
const executablePath = [
  process.env.PYMASTER_CHROME,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
].find(path => path && existsSync(path));
assert.ok(executablePath, 'Set PYMASTER_CHROME to a Chromium browser executable.');
await mkdir(qa, { recursive: true });
const profile = await mkdtemp(join(qa, 'profile-'));
const lesson = async id => JSON.parse(await readFile(join(root,'content','lessons',id.slice(1)+'.json'), 'utf8'));
const output = [];
const browserErrors = [];
const outgoing = [];
let launcher;
let context;
let browserVersion;
const mark = text => { console.log('PASS ' + text); output.push(text); };
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const waitText = (scope, name) => scope.getByText(name, { exact: false }).first().waitFor({ timeout: 16_000 });
const check = page => button(page.locator('.workbench'), 'Перевірити');
const active = page => page.locator('.practice-layout .cm-content').first();
const edit = (target, code) => target.fill(code);
const benchButton = (bench, name) => button(bench, name);
const terminal = bench => bench.locator('.terminal');

async function navigate(page, data) {
  const link = page.locator('button.chapter-link').filter({ hasText: data.title }).first();
  const group = link.locator('xpath=ancestor::details[1]');
  if (await group.count() && !(await group.getAttribute('open') !== null)) await group.locator('summary').click();
  await link.click();
  await page.getByRole('heading', { level: 1, name: data.title }).waitFor();
}
async function task(page, data, number) {
  await button(page, 'Практика').click();
  await page.getByRole('button', { name: new RegExp('^Вправа ' + number + ' —') }).click();
  await page.getByRole('heading', { name: data.tasks[number-1].title, exact: true }).waitFor();
}
async function answer(page, exercise, solution) {
  if (exercise.grade.kind === 'trace') {
    await page.getByRole('textbox', { name:'Твоя відповідь' }).fill(solution);
    await button(page.locator('.answer-panel'), 'Перевірити').click();
  } else if (exercise.grade.kind === 'choice') {
    await page.locator('.answer-choices input').nth(solution).check();
    await button(page.locator('.answer-panel'), 'Перевірити').click();
  } else {
    await edit(active(page), solution);
    await check(page).click();
  }
  await waitText(page.locator('.feedback'), 'Перевірку пройдено');
}

async function screenshot(page, name, width, height) {
  await page.setViewportSize({width,height});
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, name + ': no horizontal overflow');
  const header = await page.locator('.header').boundingBox();
  assert.ok(header && header.y >= 0 && header.x + header.width <= width + 1, name + ': header fits');
  await page.screenshot({ path: join(qa,name+'.png'), animations: 'disabled' });
}

async function startBrowser() {
  const opened = await chromium.launchPersistentContext(profile, {
    locale: 'uk-UA',
    executablePath, viewport:{width:1440,height:900}, acceptDownloads:true,
    args: ['--disable-background-networking','--disable-component-update','--no-first-run','--disable-crash-reporter'],
  });
  browserVersion = opened.browser()?.version() ?? browserVersion;
  await opened.route(/^https?:\/\//, async route => {
    const url = route.request().url();
    if (new URL(url).origin === base) await route.continue();
    else { outgoing.push(url); await route.abort('internetdisconnected'); }
  });
  const page = opened.pages()[0] ?? await opened.newPage();
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text()); });
  page.setDefaultTimeout(9000);
  await page.goto(base).catch(async error => { await opened.close(); throw error; });
  return { opened, page };
}
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);

try {
  const serverPath = process.platform === 'win32' ? 'cmd.exe' : process.execPath;
  const args = process.platform === 'win32' ? ['/d','/c','Start-PyMaster.cmd'] : ['scripts/serve.mjs'];
  launcher = spawn(serverPath, args, { cwd:root, env:{...process.env, PYMASTER_NO_OPEN:'1'}, windowsHide:true });
  let serverOutput = '';
  await new Promise((done,fail) => {
    const timer = setTimeout(() => fail(new Error('Launcher readiness timeout: ' + serverOutput)), 12_000);
    launcher.on('error', error => { clearTimeout(timer); fail(error); });
    launcher.on('exit', code => { clearTimeout(timer); fail(new Error('Launcher exited ' + code + ': ' + serverOutput)); });
    launcher.stdout.on('data', chunk => { serverOutput += chunk; if (serverOutput.includes('Ctrl+C')) { clearTimeout(timer); done(); } });
    launcher.stderr.on('data', chunk => { serverOutput += chunk; });
  });
  const one = await lesson('L01'), two = await lesson('L02'), branches = await lesson('L09'), middle = await lesson('L16'), numpy = await lesson('L24'), last = await lesson('L30');
  let acquired = await startBrowser();
  context = acquired.opened;
  let page = acquired.page;
  assert.equal(await saved(page), null);
  await button(page,'Почати навчання').click();
  await page.getByRole('heading', { name:one.title, exact:true }).waitFor();
  await screenshot(page,'01-lesson-1440x900',1440,900);
  const skip = page.locator('a.skip');
  assert.equal(await skip.textContent(),'До вмісту');
  await skip.focus();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()),'До вмісту');
  await page.keyboard.press('Enter');
  await button(page,'Коротка діагностика').click();
  await waitText(page,'діагностик');
  await button(page,'До пояснення').click();
  mark('Cold Windows launcher, empty state, keyboard and diagnostic');

  let bench = page.locator('.example .workbench').first();
  const editor = bench.locator('.cm-content');
  await edit(editor, 'if True:');
  await editor.press('End');
  await editor.press('Enter');
  await page.keyboard.type('pass');
  assert.equal((await saved(page)).drafts['L01/example/0'], 'if True:\n    pass');
  assert.ok(await bench.locator('.cm-lineNumbers').count());
  await edit(editor, 'probe = 10\nprint(probe + 7)');
  await benchButton(bench,'Запустити').click();
  await waitText(terminal(bench), '17');
  await edit(editor, 'print(probe)');
  await benchButton(bench,'Запустити').click();
  await waitText(terminal(bench), 'NameError');
  for (const [code, error] of [['if True print(1)','SyntaxError'],['print(1 + "a")','TypeError'],['print(1 / 0)','ZeroDivisionError'],['print(input())','EOFError'],['print("x" * 21000)','Перевищено ліміт виводу']]) {
    await edit(editor,code);
    await benchButton(bench,'Запустити').click();
    await waitText(terminal(bench),error);
  }
  await edit(editor,'while True:\n    pass');
  await benchButton(bench,'Запустити').click();
  await waitText(terminal(bench),'Час виконання вичерпано');
  await benchButton(bench,'Запустити').click();
  await benchButton(bench,'Зупинити').click();
  await waitText(terminal(bench),'Виконання зупинено');
  await benchButton(bench,'Відновити приклад').click();
  await benchButton(bench,'Запустити').click();
  assert.equal(await terminal(bench).locator('.stdout').textContent({ timeout:16_000 }),one.examples[0].expect.stdout);
  mark('Real execution, fresh globals, runtime exceptions, EOF, output cap, timeout, Stop and recovery');

  await task(page,one,6);
  await edit(active(page),'print(999)');
  await check(page).click();
  await waitText(page.locator('.feedback'),'Потрібно виправити відповідь');
  assert.equal(await page.getByRole('button',{name:/^Спробувати:/}).count(),2);
  await waitText(page.locator('.feedback'),'Очікували');
  await task(page,one,5);
  const answers = [];
  const watchAnswer = request => { if (/\/assets\/01\.json-[^/]+\.js$/u.test(request.url())) answers.push(request.url()); };
  page.on('request',watchAnswer);
  assert.equal(await page.locator('.solution-box').count(),0);
  await button(page,'Підказка').click();
  for (let i=0;i<3;i++) await button(page,'Наступна підказка').click();
  assert.equal((await saved(page)).hints['L01-E05'],4);
  assert.equal(answers.length,0);
  await button(page,'Показати розв’язок').click();
  await button(page.getByRole('dialog',{name:'Відкрити розв’язок?'}),'Відкрити').click();
  await page.locator('.solution-box pre').waitFor({timeout:8000});
  assert.equal(answers.length,1);
  assert.ok((await saved(page)).revealed.includes('L01-E05'));
  assert.ok(await page.getByRole('button',{name:/^Нова вправа:/}).count() >= 2);
  await page.getByRole('button',{name:/^Нова вправа:/}).first().click();
  const reviewId = (await saved(page)).current.activity.split(':')[1];
  const reviewExercise = one.variants.find(task => task.id === reviewId);
  assert.ok(reviewExercise);
  await answer(page,reviewExercise,one.solutions[reviewId].answer);
  mark('Wrong feedback, two remediations, four hints and delayed solution fetch');

  await task(page,one,6);
  await edit(active(page),one.solutions['L01-E06'].answer);
  await button(page,'Довідник').click();
  const reference = page.getByRole('dialog',{name:'Довідник'});
  await reference.getByRole('searchbox').fill('остача');
  await waitText(reference,'остача');
  const pin = reference.getByRole('button',{name:/^Закріпити /}).first();
  await pin.click();
  await button(reference,'Закріплені').click();
  assert.ok(await reference.getByRole('button',{name:/^Відкріпити /}).count() >= 1);
  await button(reference,'Закрити').click();
  await button(page,'Нотатки').click();
  await page.getByRole('textbox',{name:'Запис для себе'}).fill('QA: збережена нотатка');
  await context.close();
  acquired = await startBrowser();
  context = acquired.opened;
  page = acquired.page;
  assert.equal(await page.getByRole('textbox',{name:'Запис для себе'}).inputValue(),'QA: збережена нотатка');
  await task(page,one,6);
  assert.equal((await saved(page)).drafts['L01-E06'],one.solutions['L01-E06'].answer);
  assert.equal((await saved(page)).pinned.length,1);
  await screenshot(page,'02-practice-1280x720',1280,720);
  await screenshot(page,'03-narrow-390x844',390,844);
  await button(page,'Зміст').click();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1440,height:900});
  mark('Drafts, notes and reference pins survive browser restart; responsive layout captured');

  // E06 used the reference during this check. Use independent checkpoint and alternate items.
  for (const id of ['L01-E03','L01-E04','L01-E07','L01-E08','L01-E02']) {
    const exercise = one.tasks.find(task => task.id === id);
    await task(page,one,one.tasks.indexOf(exercise)+1);
    await answer(page,exercise,one.solutions[id].answer);
  }
  await button(page,'Підсумок').click();
  await waitText(page.getByRole('main'),'Урок пройдено');
  await button(page,'Наступний урок').click();
  await page.getByRole('heading',{name:two.title,exact:true}).waitFor();
  mark('Independent graded checkpoint and continuation to L02');

  await navigate(page,branches);
  await task(page,branches,1);
  const displayedCode = page.locator('.practice-prompt .multiline');
  assert.equal(await displayedCode.evaluate(node => getComputedStyle(node).whiteSpace), 'pre-wrap');
  assert.match(await displayedCode.textContent(), /    print/);
  await answer(page,branches.tasks[0],branches.solutions['L09-E01'].answer);
  await navigate(page,middle);
  await task(page,middle,6);
  await answer(page,middle.tasks[5],middle.solutions[middle.tasks[5].id].answer);
  assert.equal((await saved(page)).attempts.some(item => item.lessonId === 'L16'),false);
  await navigate(page,numpy);
  bench = page.locator('.example .workbench').first();
  const wheel = page.waitForResponse(response => response.url().endsWith('.whl') && response.status() === 200);
  await benchButton(bench,'Запустити').click();
  await wheel;
  assert.equal(await terminal(bench).locator('.stdout').textContent({ timeout:16_000 }),numpy.examples[0].expect.stdout);
  await screenshot(page,'05-numpy-1440x900',1440,900);
  await navigate(page,last);
  await task(page,last,6);
  await answer(page,last.tasks[5],last.solutions['L30-E06'].answer);
  assert.equal((await saved(page)).attempts.some(item => item.lessonId === 'L30'),false);
  mark('Middle and final practice previews, real NumPy wheel and no preview mastery');

  await button(page,'Підсумковий проєкт').click();
  const cap = page.locator('.workbench').first();
  const smokeCode = 'first = input()\nsecond = input()\nprint(first, second)';
  await edit(cap.locator('.cm-content'),smokeCode);
  await page.getByRole('textbox',{name:'Вхідні дані Python'}).fill('чай\n7');
  await benchButton(cap,'Запустити').click();
  await waitText(terminal(cap),'чай 7');
  let downloading = page.waitForEvent('download');
  await benchButton(cap,'Експорт .py').click();
  let downloaded = await downloading;
  assert.equal(downloaded.suggestedFilename(),'pymaster-expenses.py');
  assert.equal(await readFile(await downloaded.path(),'utf8'), smokeCode);
  await screenshot(page,'06-capstone-1440x900',1440,900);
  await button(page,'Музична статистика').click();
  assert.equal(await page.locator('.workbench .cm-content').first().textContent(),'');
  await button(page,'Аналізатор витрат').click();
  assert.equal(await page.getByRole('textbox',{name:'Вхідні дані Python'}).inputValue(),'чай\n7');
  mark('Capstone multiline stdin, separate variant drafts and exact Python source export');

  await button(page,'Налаштування').click();
  const settings = page.getByRole('dialog',{name:'Налаштування'});
  const file = settings.locator('input[type=file]');
  await file.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"version":42}')});
  await waitText(settings,'Не вдалося імпортувати');
  downloading = page.waitForEvent('download');
  await button(settings,'Експорт резервної копії').click();
  downloaded = await downloading;
  const backup = await readFile(await downloaded.path());
  assert.equal(JSON.parse(backup).notes.L01,'QA: збережена нотатка');
  await button(settings,'Скинути поступ').click();
  let confirm = page.getByRole('dialog',{name:'Скинути весь поступ?'});
  await button(confirm,'Скасувати').click();
  assert.equal((await saved(page)).notes.L01,'QA: збережена нотатка');
  await button(settings,'Скинути поступ').click();
  await button(confirm,'Скинути').click();
  assert.deepEqual((await saved(page)).notes,{});
  await button(page,'Налаштування').click();
  await file.setInputFiles({name:'backup.json',mimeType:'application/json',buffer:backup});
  confirm = page.getByRole('dialog',{name:'Імпортувати поступ?'});
  await button(confirm,'Замінити поступ').click();
  assert.equal((await saved(page)).notes.L01,'QA: збережена нотатка');
  assert.equal((await saved(page)).current.lesson,'capstone');
  mark('Malformed import rejection, reset confirmation and exported backup restoration');

  // Seed a completed course in the disposable test profile to exercise the final rubric gate.
  const completed = JSON.parse(backup);
  completed.attempts = [];
  for (let number=1; number<=30; number++) {
    const unit = await lesson('L' + String(number).padStart(2,'0'));
    for (const exercise of unit.tasks.filter(task => unit.checkpoint.includes(task.id))) {
      const { id, skills, family, format } = exercise;
      completed.attempts.push({ id, lessonId:unit.id, skills, family, format, correct:true, first:true, hint:0, revealed:false, reference:false, at:Date.now() });
    }
  }
  await button(page,'Налаштування').click();
  await file.setInputFiles({name:'completed-test-profile.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(completed))});
  await button(page.getByRole('dialog',{name:'Імпортувати поступ?'}),'Замінити поступ').click();
  await button(page,'Відкрити нову умову').click();
  await waitText(page,'Спершу перевір поведінку програми');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await button(page,'Відкрити нову умову').click();
  await waitText(page,'Додай фільтр за мінімальною сумою');
  await benchButton(cap,'Запустити').click();
  await waitText(terminal(cap),'чай 7');
  await page.getByRole('textbox',{name:'Пояснення своєї роботи'}).fill('Тестова відповідь для перевірки форми рубрики.');
  const scores = page.getByRole('spinbutton');
  for (const [i,value] of [40,20,15,10,15].entries()) await scores.nth(i).fill(String(value));
  await button(page,'Зберегти самооцінку').click();
  await waitText(page,'Збережено: 100 зі 100');
  assert.equal((await saved(page)).capstone.expenses.essential,true);
  mark('Capstone change gate and manual rubric save using a synthetic completed profile');

  await navigate(page,one);
  await task(page,one,6);
  const originalRatio = await page.evaluate(() => window.devicePixelRatio);
  await context.close();
  const preferencesPath = join(profile,'Default','Preferences');
  const preferences = JSON.parse(await readFile(preferencesPath,'utf8'));
  // Chromium stores browser zoom as a base-1.2 level under the default partition key.
  preferences.partition ??= {};
  preferences.partition.default_zoom_level = { x: Math.log(1.25) / Math.log(1.2) };
  await writeFile(preferencesPath,JSON.stringify(preferences));
  acquired = await startBrowser();
  context = acquired.opened;
  page = acquired.page;
  await page.waitForFunction(ratio => Math.abs(window.devicePixelRatio / ratio - 1.25) < .01, originalRatio);
  assert.equal(await page.evaluate(() => window.innerWidth),1152);
  await screenshot(page,'04-browser-zoom-125-percent',1440,900);
  mark('Native Chromium 125% zoom with 1152 CSS pixels of available width');

  assert.deepEqual(outgoing,[]);
  assert.deepEqual(browserErrors,[]);
  mark('Zero off-origin requests and zero browser errors under external HTTP(S) blocking');
} finally {
  await context?.close().catch(() => {});
  if (launcher?.pid) {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe',['/PID',String(launcher.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
      await new Promise(done => { killer.on('error',done); killer.on('exit',done); });
    } else launcher.kill();
  }
  await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100}).catch(() => {});
  await writeFile(join(qa,'browser-results.json'),JSON.stringify({browserVersion, passed:output, browserErrors, outgoing},null,2)+'\n');
}
