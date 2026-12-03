import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { loadPyodide } from 'pyodide';

let execute;
before(async () => {
  const runtime = await loadPyodide({
    packageBaseUrl: fileURLToPath(new URL('../public/python/',import.meta.url)).replaceAll('\\','/'),
    stdout() {}, stderr() {},
  });
  await runtime.loadPackage('numpy', { messageCallback() {} });
  runtime.runPython(await readFile(new URL('../src/runtime/executor.py',import.meta.url),'utf8'));
  execute = runtime.globals.get('_pymaster_execute');
});
after(() => execute?.destroy());

const scenarios = [
  ['L01-E06', "total = count * price\nprint('Разом', total)", "print('Разом', price * count)"],
  ['L06-E07', "def farthest(a, b):\n    return max((a, b), key=abs)", "def farthest(a, b):\n    return max(a, b)"],
  ['L14-E05', '(x.as_integer_ratio()) [1]', 'x.as_integer_ratio()[0]'],
  ['L25-E05', "def totals_by_category(rows):\n    totals = {}\n    for row in rows:\n        name = row['category']\n        if name not in totals:\n            totals[name] = 0\n        totals[name] += row['price']\n    return totals",
    "def totals_by_category(rows):\n    return {row['category']: row['price'] for row in rows}"],
  ['L27-E05', 'assert (delivery_cost(0), delivery_cost(2), delivery_cost(3)) == (0, 5, 9)', 'assert delivery_cost(0) == 0'],
  ['L29-E08', "def percent(done, target):\n    if target == 0:\n        return None\n    else:\n        return 100 * done / target\n\ndef display(done, target):\n    number = percent(done, target)\n    if number is None:\n        return 'немає'\n    return format(number, '.1f') + '%'",
    "def display(done, target):\n    if target == 0:\n        return 'немає'\n    return format(100 * done / target, '.1f') + '%'"],
];

for (const [id, alternate, wrong] of scenarios) test(id + ' accepts an alternate and rejects a plausible mistake', async () => {
  const lesson = JSON.parse(await readFile(new URL('../content/lessons/' + id.slice(1,3) + '.json',import.meta.url),'utf8'));
  const { grade } = lesson.tasks.find(task => task.id === id);
  const check = code => JSON.parse(execute(JSON.stringify({ code, grade })));
  const positive = check(alternate);
  const negative = check(wrong);
  assert.equal(positive.status,'ok',JSON.stringify(positive));
  assert.equal(positive.cases.length,grade.cases.length);
  assert.ok(positive.cases.every(item => item.ok),JSON.stringify(positive));
  assert.equal(negative.status,'ok',JSON.stringify(negative));
  assert.ok(negative.cases.some(item => !item.ok),JSON.stringify(negative));
});
