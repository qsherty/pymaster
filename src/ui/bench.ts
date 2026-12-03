import { t, language } from '../i18n';
import { translatedCaseName } from '../course';
import type { Exercise, PythonGrade } from '../model';
import type { CaseResult, PythonError, PythonRequest, RunResult } from '../runtime-contract';
import { runner } from '../runtime';
import { action, el } from './dom';
import { mountEditor } from './editor';
import { workspace, type ConsoleRecord } from './workspace';
import './bench.css';

const messages = (): Record<RunResult['status'], string> => ({
  ok: t('Виконання завершено.', "Execution complete."),
  error: t('Python повідомив про помилку.', "Python reported an error."),
  timeout: t('Час виконання вичерпано. Перевір, чи має цикл умову завершення.', "Execution timed out. Check that the loop can terminate."),
  stopped: t('Виконання зупинено.', "Execution stopped."),
  limit: t('Перевищено ліміт виводу.', "Output limit exceeded."),
  unavailable: t('Не вдалося запустити Python. Перевір, чи підготовлено локальне середовище.', "Python could not start. Check that the local runtime has been prepared."),
});

function headline(label: string, status: string) {
  return el('div', 'terminal-heading', el('span', 'terminal-label', label), el('span', 'terminal-state', status));
}

const exceptionNotes: Record<string, [string, string]> = {
  ZeroDivisionError: ['Дільник дорівнює нулю. Перевір його значення перед діленням.', 'The denominator is zero. Check its value before dividing.'],
  NameError: ['Python не знайшов це ім’я. Перевір написання й місце, де його створено.', 'Python could not find this name. Check its spelling and where it is defined.'],
  IndexError: ['Індекс виходить за межі послідовності. Перевір її довжину перед зверненням.', 'The index falls outside the sequence. Check its length before looking up an element.'],
  KeyError: ['Словник не має цього ключа. Перевір точне написання або передбач відсутній ключ.', 'The key is missing from the dictionary. Check its spelling or handle the missing key.'],
  TypeError: ['Дія не підтримує цей тип значення. Перевір операнди або аргументи.', 'This operation does not support the value\'s type. Check the operands or arguments.'],
  ValueError: ['Значення має допустимий тип, але такий вміст або аргумент не підходить для дії.', 'The operation accepts this type, but the value or argument is unsuitable.'],
  AttributeError: ['Об’єкт не має цього атрибута чи методу. Перевір його тип і написання імені.', 'This object has no such attribute or method. Check its type and the spelling of the name.'],
  EOFError: ['Для input() закінчилися рядки. Додай потрібні відповіді у поле вводу.', 'input() has no more lines to read. Supply the required replies in the input field.'],
  IndentationError: ['Перевір відступи рядка й сусідніх рядків у тому самому блоці.', 'Check the indentation on this line and nearby lines in the same block.'],
  SyntaxError: ['Перевір написання конструкції на позначеному рядку та перед ним.', 'Check the syntax on the highlighted line and the line before it.'],
};

function exception(error: PythonError) {
  const description = error.syntax ? t('Синтаксична помилка', "Syntax error") : t('Виняток Python', "Python exception");
  const note = Object.hasOwn(exceptionNotes, error.type) ? exceptionNotes[error.type] : undefined;
  return el('div', 'terminal-channel terminal-exception',
    el('div', 'terminal-channel-name', description + (error.line ? t(' · рядок ', " · line ") + error.line : '')),
    el('pre', 'runtime-error' + (error.trace ? ' traceback' : ''), error.trace || (error.type + (error.message ? ': ' + error.message : ''))),
    note ? el('p', 'terminal-guide', t(...note)) : undefined);
}

function diagnostic(result: RunResult) {
  return result.error ?? result.cases?.find(sample => !sample.ok && sample.error)?.error;
}

export function outputText(target: HTMLElement, result: RunResult, mode: ConsoleRecord['mode'] = 'run') {
  const count = result.cases?.length ?? 0;
  const passed = result.cases?.filter(item => item.ok).length ?? 0;
  const failed = count > passed;
  const summary = mode === 'check' && result.status === 'ok' && count
    ? (failed ? t('Є невдалі тести · ', "Some tests failed · ") : t('Усі тести пройдено · ', "All tests passed · ")) + passed + '/' + count
    : messages()[result.status];
  target.dataset.state = failed ? 'failed' : result.status;
  target.replaceChildren(headline(mode === 'check' ? t('Перевірка', "Assessment") : t('Консоль Python', "Python console"), summary));
  if (result.stdout) target.append(el('div', 'terminal-channel', el('div', 'terminal-channel-name', t('Стандартний вивід', "Standard output")), el('pre', 'stdout', result.stdout)));
  if (result.stderr) target.append(el('div', 'terminal-channel', el('div', 'terminal-channel-name', t('Діагностичний потік', "Standard error")), el('pre', 'stderr', result.stderr)));
  const error = diagnostic(result);
  if (error?.trace || result.status === 'error') {
    if (error) target.append(exception(error));
  }
}

const caseMessages = new Map([
  ['Бракує конструкції, яку перевіряє завдання.', 'The submission is missing a construct required by this exercise.'],
  ['Функція з указаною назвою відсутня.', 'The function is missing or has a different name.'],
  ['Очікуваний виняток не виник.', 'The expected exception was not raised.'],
  ['Результат виразу або повернене значення відрізняється.', 'The expression result or return value differs.'],
  ['Текст у виведенні відрізняється.', 'The printed output differs.'],
]);

function localizedDetail(detail: string): string {
  if (language() === 'uk') return detail;
  const state = /^Кінцеве значення «(.+)» відрізняється\.$/u.exec(detail);
  if (state) return 'The final value of ' + state[1] + ' differs.';
  const context = 'Помилка підготовки тесту. ';
  if (detail.startsWith(context)) return 'The test fixture could not be prepared. ' + detail.slice(context.length);
  return caseMessages.get(detail) ?? detail;
}

export function caseFeedback(result: CaseResult, exerciseId?: string): HTMLElement {
  const detail = el('div', '', el('strong', '', exerciseId ? translatedCaseName(exerciseId, result.name) : result.name));
  const fields = el('dl');
  if (result.expected !== undefined) fields.append(el('dt', '', t('Очікували', "Expected")), el('dd', '', el('code', '', stringify(result.expected))));
  if (result.actual !== undefined) fields.append(el('dt', '', t('Отримали', "Actual")), el('dd', '', el('code', '', stringify(result.actual))));
  if (fields.childElementCount) detail.append(fields);
  if (result.error) {
    detail.append(el('p', 'soft-note', t('Повідомлення Python наведено в консолі.', "The console shows the original Python message.")));
  } else if (result.detail) {
    detail.append(el('p', 'soft-note', localizedDetail(result.detail)));
  }
  return detail;
}

export function stringify(value: unknown): string {
  if (value === null) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  return typeof value === 'string' ? JSON.stringify(value) : (JSON.stringify(value) ?? '');
}

export function pythonGrade(exercise: Exercise): PythonGrade | undefined {
  return 'cases' in exercise.grade ? exercise.grade : undefined;
}

export function packagesFor(lessonId: string) {
  return lessonId === 'L24' ? ['numpy'] : undefined;
}

export type BenchOptions = {
  title: string; code: string; save: (value: string) => void; run: (value: string) => PythonRequest; reset?: string;
  check?: (value: string) => PythonRequest; onCheck?: (result: RunResult) => void; size?: 'small' | 'project';
  onRun?: (result: RunResult) => void;
  exportCode?: (value: string) => void;
  storageId?: string;
};

function fingerprint(code: string) {
  let hash = 2166136261;
  for (let index = 0; index < code.length; index++) hash = Math.imul(hash ^ code.charCodeAt(index), 16777619);
  return code.length + ':' + (hash >>> 0).toString(16);
}

export function workbench(options: BenchOptions) {
  const host = el('section', 'workbench');
  host.setAttribute('aria-label', options.title);
  const codeHost = el('div', 'editor-space' + (options.size ? ' ' + options.size : ''));
  const output = el('div', 'terminal', headline(t('Консоль Python', "Python console"), t('Готово до запуску', "Ready to run")));
  output.setAttribute('role', 'log');
  output.setAttribute('aria-live', 'polite');
  let busy = false;
  let disposed = false;
  const start = async (checking: boolean) => {
    if (busy || disposed) return;
    const source = editor.get();
    const request = checking && options.check ? options.check(source) : options.run(source);
    const mode = checking ? 'check' : 'run';
    busy = true;
    runButton.disabled = true;
    if (checkButton) checkButton.disabled = true;
    stopButton.disabled = false;
    editor.setErrorLine();
    output.dataset.state = 'busy';
    output.replaceChildren(headline(checking ? t('Перевірка', "Assessment") : t('Консоль Python', "Python console"), checking ? t('Перевіряємо…', "Checking…") : t('Запускаємо Python…', "Starting Python…")));
    try {
      const result = await runner.run(request);
      if (!disposed) {
        outputText(output, result, mode);
        if (editor.get() === source) editor.setErrorLine(diagnostic(result)?.line);
        if (options.storageId) workspace.setOutput(options.storageId, { mode, result, source: fingerprint(source) });
        if (checking) options.onCheck?.(result);
        else options.onRun?.(result);
      }
    } catch {
      if (!disposed) outputText(output, { status: 'unavailable', stdout: '', stderr: '' }, mode);
    } finally {
      busy = false;
      runButton.disabled = false;
      if (checkButton) checkButton.disabled = false;
      stopButton.disabled = true;
    }
  };
  const runButton = action(t('Запустити', "Run"), () => void start(false), 'button compact');
  const stopButton = action(t('Зупинити', "Stop"), () => runner.stop(), 'button compact');
  stopButton.disabled = true;
  const checkButton = options.check ? action(t('Перевірити', "Check"), () => void start(true), 'button primary compact') : undefined;
  const resetButton = options.reset === undefined ? undefined : action(t('Відновити приклад', "Reset example"), () => editor.replace(options.reset!), 'button compact');
  const exportButton = options.exportCode ? action(t('Експорт .py', "Export .py"), () => options.exportCode?.(editor.get()), 'button compact') : undefined;
  const fullscreen = action(t('На весь екран', "Full screen"), () => toggleExpanded(), 'button compact bench-fullscreen');
  fullscreen.setAttribute('aria-pressed', 'false');
  const toolbar = el('div', 'inline-actions', runButton, stopButton, checkButton, resetButton, exportButton, fullscreen);
  const keyboard = el('div', 'bench-shortcuts', el('kbd', '', 'Ctrl+Enter'),
    options.check ? t(' — перевірити · ', " to check · ") : t(' — запустити · ', " to run · "), el('kbd', '', 'Esc'), t(' потім ', " then "), el('kbd', '', 'Tab'), t(' — вийти з редактора', " leaves the editor"));
  host.append(el('div', 'workbench-head', el('span', 'workbench-title', options.title), toolbar), codeHost, output, keyboard);
  const editor = mountEditor(codeHost, options.title, options.code, options.save, () => void start(Boolean(options.check)), {
    fontSize: workspace.state.editorFontSize, enhancedComments: workspace.state.betterComments,
  });
  const cached = options.storageId ? workspace.state.outputs[options.storageId] : undefined;
  if (cached) {
    outputText(output, cached.result, cached.mode);
    if (cached.source === fingerprint(options.code)) editor.setErrorLine(diagnostic(cached.result)?.line);
  }

  let dialog: HTMLDialogElement | undefined;
  let placeholder: HTMLDivElement | undefined;
  function collapse(restoreFocus: boolean) {
    if (!dialog) return;
    host.classList.remove('bench-expanded');
    if (placeholder?.isConnected) placeholder.replaceWith(host);
    dialog.remove();
    dialog = undefined;
    placeholder = undefined;
    fullscreen.textContent = t('На весь екран', "Full screen");
    fullscreen.setAttribute('aria-pressed', 'false');
    if (restoreFocus) fullscreen.focus({ preventScroll: true });
  }
  function toggleExpanded() {
    if (dialog) { dialog.close(); return; }
    placeholder = el('div', 'bench-placeholder');
    placeholder.style.height = host.offsetHeight + 'px';
    host.before(placeholder);
    const panel = el('dialog', 'bench-dialog');
    dialog = panel;
    panel.setAttribute('aria-label', options.title + t(' · повноекранний режим', " · full screen"));
    panel.addEventListener('close', () => { if (dialog === panel) collapse(!disposed); }, { once: true });
    host.classList.add('bench-expanded');
    fullscreen.textContent = t('Вийти з повноекранного режиму', "Exit full screen");
    fullscreen.setAttribute('aria-pressed', 'true');
    panel.append(host);
    document.body.append(panel);
    panel.showModal();
    fullscreen.focus();
  }

  return {
    host,
    updatePreferences() {
      editor.setPreferences({ fontSize: workspace.state.editorFontSize, enhancedComments: workspace.state.betterComments });
    },
    destroy() {
      disposed = true;
      if (busy) runner.stop();
      collapse(false);
      editor.destroy();
    },
  };
}
