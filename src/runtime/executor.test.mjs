import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';

let execute;
let pyodide;

before(async () => {
  const packageBaseUrl = fileURLToPath(new URL('../../public/python/', import.meta.url));
  pyodide = await loadPyodide({ packageBaseUrl, jsglobals: Object.freeze(Object.create(null)) });
  pyodide.runPython(await readFile(new URL('./executor.py', import.meta.url), 'utf8'));
  execute = pyodide.globals.get('_pymaster_execute');
});

after(() => execute?.destroy());

function run(code, options = {}) {
  return JSON.parse(execute(JSON.stringify({ code, ...options })));
}

function check(code, kind, cases, options = {}) {
  return run(code, { grade: { kind, cases, ...options } }).cases.map(item => item.ok);
}

test('captures real Python output and the exact class of ordinary errors', () => {
  assert.equal(run('print(2 ** 7)').stdout, '128\n');
  assert.equal(run('print(').error.type, 'SyntaxError');
  assert.equal(run('1 + "x"').error.type, 'TypeError');
  assert.equal(run('1 / 0').error.type, 'ZeroDivisionError');
});

test('shows the actual Python traceback with the last reliable learner line', () => {
  const code = 'def fail():\n    return 1 / 0\n\nfail()';
  const result = run(code);
  assert.equal(result.error.line, 2);
  assert.match(result.error.trace, /Traceback \(most recent call last\)/u);
  assert.match(result.error.trace, /line 4, in <module>[\s\S]+line 2, in fail/u);
  assert.match(result.error.trace, /return 1 \/ 0/u);
  assert.match(result.error.trace, /ZeroDivisionError: division by zero/u);
  assert.doesNotMatch(result.error.trace, /executor\.py|in _run/u);
  const syntax = run('context = 1\nvalue =', { learnerLineOffset: 1 }).error;
  assert.equal(syntax.syntax, true);
  assert.equal(syntax.line, 1);
  assert.match(syntax.trace, /SyntaxError: invalid syntax/u);
  assert.equal(run('print(unknown)\nnew_variable = 1', { learnerLineOffset: 1 }).error.line, undefined);
});

test('reports graded Python errors without changing pass or fail decisions', () => {
  const grade = { kind: 'function', entry: 'measure', cases: [{ name: 'input', args: [0], expected: 0 }] };
  const failure = run('def measure(value):\n    return 1 / value', { grade }).cases[0];
  assert.equal(failure.ok, false);
  assert.equal(failure.error.line, 2);
  assert.match(failure.error.trace, /ZeroDivisionError/u);
  const pass = run('def measure(value):\n    return 0', { grade }).cases[0];
  assert.equal(pass.ok, true);
  assert.equal(pass.error, undefined);
  const expression = run('\n\n  unknown', { grade: { kind: 'expression', cases: [{ name:'value', expected:0 }] } });
  assert.equal(expression.cases[0].error.line, 3);
});

test('passes each stdin entry once and separates stderr', () => {
  const result = run("import sys\nprint(input('> '))\nprint('warning', file=sys.stderr)", { stdin: ['entry'] });
  assert.deepEqual([result.stdout, result.stderr], ['> entry\n', 'warning\n']);
  assert.equal(run('input(); input()', { stdin: [''] }).error.type, 'EOFError');
});

test('starts each request and each test case with fresh globals', () => {
  run('scratch = 99\nimport math\nmath.pi = 2');
  assert.equal(run('print(scratch)').error.type, 'NameError');
  assert.equal(run('import math\nprint(math.pi)').stdout, '3.141592653589793\n');
  const cases = [{ name: 'first', args: [1], expected: [1] }, { name: 'second', args: [2], expected: [2] }];
  assert.deepEqual(check('values = []\ndef collect(value):\n values.append(value)\n return values', 'function', cases, { entry: 'collect' }), [true, true]);
});

test('preserves whitespace relevant to output and offers strict trailing newlines', () => {
  const cases = [{ name: 'regular', setup: 'amount = 3', stdout: '3\n' }];
  assert.deepEqual(check('print(amount, end="")', 'output', cases), [true]);
  assert.deepEqual(check('print(amount, end=" ")', 'output', cases), [false]);
  assert.deepEqual(check('print(amount, end="")', 'output', cases, { strictOutput: true }), [false]);
  assert.deepEqual(check('print(amount, end="\\n\\n")', 'output', cases), [false]);
});

test('accepts equivalent expressions and checks explicitly required AST constructs', () => {
  const cases = [{ name: 'spaces', setup: 'text = "  x  "', expected: 'x' }];
  assert.deepEqual(check('  text.strip()  ', 'expression', cases), [true]);
  assert.deepEqual(check('text.strip()', 'expression', cases, { syntax: ['ListComp'] }), [false]);
});

test('grades exact learner exceptions and rejects matching setup failures', () => {
  const cases = [{ name: 'expected exception', error: 'ZeroDivisionError' }];
  assert.deepEqual(check('1 / 0', 'output', cases), [true]);
  assert.deepEqual(check('print(', 'output', cases), [false]);
  assert.deepEqual(check('print(1)', 'output', [{ ...cases[0], setup: '1 / 0' }]), [false]);
});

test('uses multiple function cases, absolute float tolerance and honest failure', () => {
  const cases = [{ name: 'zero', args: [0], expected: 0.3 }, { name: 'positive', args: [2], expected: 2.3 }];
  const options = { entry: 'add', tolerance: 1e-10 };
  assert.deepEqual(check('def add(value): return value + .1 + .2', 'function', cases, options), [true, true]);
  assert.deepEqual(check('def add(value): return value', 'function', cases, options), [false, false]);
});

test('compares mutation separately from a function returning None', () => {
  const cases = [{ name: 'append', args: [[1]], expected: null, state: { $args: [[1, 2]] } }];
  assert.deepEqual(check('def append(values): values.append(2)', 'function', cases, { entry: 'append' }), [true]);
  assert.deepEqual(check('def append(values): return values + [2]', 'function', cases, { entry: 'append' }), [false]);
  assert.deepEqual(check('values.append(3)', 'state', [{ name: 'state', setup: 'values = [1]', state: { values: [1, 2] } }]), [false]);
});

test('distinguishes tuple, list, boolean and numeric types in graded values', () => {
  const tuple = [{ name: 'tuple', expected: { $tuple: [1] } }];
  assert.deepEqual(check('(1,)', 'expression', tuple), [true]);
  assert.deepEqual(check('[1]', 'expression', tuple), [false]);
  assert.deepEqual(check('True', 'expression', [{ name: 'number', expected: 1 }]), [false]);
});

test('caps aggregate output even if the learner handles the stream error', () => {
  for (const code of ["while True: print('x' * 1000)", "try:\n print('x' * 30000)\nexcept:\n pass"]) {
    const result = run(code);
    assert.equal(result.status, 'limit');
    assert.equal(result.stdout.length, 20_000);
  }
  assert.equal(run("print('still available')").stdout, 'still available\n');
});

test('exposes course documentation functions and limits direct filesystem/browser access', () => {
  assert.match(run('help(round)').stdout, /round\(/u);
  assert.match(run('from math import sqrt\nhelp(sqrt)').stdout, /sqrt\(/u);
  assert.equal(run("open('file')").error.type, 'NameError');
  assert.equal(run('import os').error.type, 'ImportError');
  assert.equal(run('import js').error.type, 'ImportError');
});

test('loads the prepared NumPy wheel and grades real array behavior', async () => {
  await pyodide.loadPackage('numpy');
  const code = 'import numpy as np\nfrom numpy.linalg import norm\nprint((np.array([1, 2]) + 4).tolist())\nprint(norm([3, 4]))';
  assert.equal(run(code).stdout, '[5, 6]\n5.0\n');
  const cases = [{ name: 'array', setup: 'import numpy as np', expected: { $ndarray: [3, 6] } }];
  assert.deepEqual(check('np.array([1, 2]) * 3', 'expression', cases), [true]);
  assert.deepEqual(check('[3, 6]', 'expression', cases), [false]);
});
