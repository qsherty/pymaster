import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadPyodide } from 'pyodide';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const json = async name => JSON.parse(await readFile(join(root, name), 'utf8'));
const outline = await json('course/curriculum.json');
const byId = new Map(outline.map(lesson => [lesson.id, lesson]));
const options = process.argv.slice(2);
const partial = options.includes('--partial');
const selected = options.filter(arg => /^L\d\d$/.test(arg));
const directory = 'content/lessons';
const entries = (await readdir(join(root, directory))).filter(file => /^\d\d\.json$/.test(file)).sort();
const lessons = (await Promise.all(entries.map(file => json(directory + '/' + file)))).filter(lesson => !selected.length || selected.includes(lesson.id));
assert.equal(outline.length, 30);
assert.equal(new Set(outline.map(lesson => lesson.level)).size, 11);
assert.equal(new Set(lessons.map(lesson => lesson.id)).size, lessons.length, 'Unique lesson IDs');
if (!partial && !selected.length) assert.equal(lessons.length, 30, 'Full release expects all 30 lessons');
if (selected.length) assert.equal(lessons.length, selected.length, 'Selected lesson files exist');
assert.ok(lessons.length, 'No lessons to validate');

const pyodide = await loadPyodide({
  packageBaseUrl: join(root, 'public', 'python') + '/', stdout: () => {}, stderr: () => {},
});
if (lessons.some(lesson => lesson.id === 'L24' || lesson.id === 'L23')) await pyodide.loadPackage('numpy', { messageCallback() {} });
pyodide.runPython(await readFile(join(root, 'src/runtime/executor.py'), 'utf8'));
const execute = pyodide.globals.get('_pymaster_execute');
const run = payload => JSON.parse(execute(JSON.stringify(payload)));
const errors = [];
const counts = { lessons: 0, levels: 0, originals: 0, reviewVariants: 0, references: 0, projects: 0, examples: 0, pythonSolutions: 0, pythonCases: 0, fixedSolutions: 0 };
const allSkills = new Set(lessons.flatMap(lesson => lesson.skills.map(skill => skill.id)));
const allTasks = new Set();
const coverage = [];
const text = value => typeof value === 'string' && value.trim().length > 0;
const ukrainian = value => text(value) && /[іїєґА-Яа-я]/iu.test(value);
const arrayOfText = value => Array.isArray(value) && value.every(text);
const formatKinds = { prediction: ['trace'], recall: ['expression'], code: ['output','state','function'],
  choice: ['choice'], order: ['order'], trace: ['trace'] };
const fixed = new Set(['choice', 'order', 'trace']);
const own = (object, key) => Object.hasOwn(object, key);
const recordFailure = (id, validate) => { try { validate(); } catch (error) { errors.push(id + ' — ' + error.message); } };

try {
  for (const lesson of lessons) {
    counts.lessons++;
    const requirement = byId.get(lesson.id);
    const tasks = [...lesson.tasks, ...lesson.variants];
    const technique = new Set(lesson.skills.map(skill => skill.id));
    recordFailure(lesson.id, () => {
      assert.ok(requirement, 'Lesson is in blueprint');
      assert.equal(lesson.level, requirement.level);
      assert.equal(lesson.title, requirement.title);
      assert.deepEqual(lesson.prerequisites, requirement.prerequisites);
      for (const required of requirement.concepts.split(',').map(s => s.trim())) assert.ok(lesson.introduced.includes(required), 'Missing concept ' + required);
      assert.ok(lesson.prerequisites.every(id => byId.has(id) && id < lesson.id));
      assert.ok(lesson.objectives.length > 0 && lesson.objectives.every(ukrainian));
      assert.ok(arrayOfText(lesson.reviewed));
      assert.ok(lesson.duration >= 45 && lesson.duration <= 90);
      assert.ok(lesson.skills.length > 0 && lesson.skills.length === technique.size && lesson.skills.every(skill => skill.id.startsWith(lesson.id) && ukrainian(skill.label)));
      assert.ok(['purpose','syntax','choice','trace','repair'].every(key => ukrainian(lesson.mentor[key])), 'Mentor blocks');
      assert.ok(lesson.examples.length > 0 && lesson.references.length > 0 && lesson.notes.length > 0 && lesson.notes.every(ukrainian) && ukrainian(lesson.summary));
      for (const reference of lesson.references) {
        assert.ok(['name','signature','types','mutation','applies','example'].every(key => text(reference[key])) && reference.keywords.length && arrayOfText(reference.keywords));
      }
      assert.ok(lesson.tasks.length >= 8 && lesson.variants.length >= 2);
      assert.equal(new Set(tasks.map(task => task.prompt.trim())).size, tasks.length, 'Distinct task instructions');
      assert.ok(lesson.tasks.some(task => task.format === 'prediction') && lesson.tasks.some(task => task.format === 'recall'));
      const checkpoint = lesson.tasks.filter(task => lesson.checkpoint.includes(task.id));
      assert.equal(checkpoint.length, lesson.checkpoint.length);
      assert.ok(checkpoint.length >= 4 && checkpoint.some(task => task.format === 'recall') && checkpoint.filter(task => task.format === 'code').length >= 2, 'Written checkpoint');
      if (lesson.id >= 'L10') assert.ok(lesson.tasks.filter(task => ['recall','code'].includes(task.format)).length >= lesson.tasks.length / 2, 'Written practice ratio');
      if (lesson.id >= 'L28') assert.ok(lesson.tasks.filter(task => task.format === 'code').length >= lesson.tasks.length * .7, 'Independent code in final levels');
      if (lesson.id >= 'L25') assert.equal(lesson.extension, true, 'Explicit extension');
      if (['L03','L18','L27'].includes(lesson.id)) {
        assert.ok(lesson.project && ukrainian(lesson.project.title) && ukrainian(lesson.project.prompt) && text(lesson.project.length) && lesson.project.checks.length >= 2, 'Independent project');
      }
      assert.deepEqual(Object.keys(lesson.solutions).sort(), tasks.map(task => task.id).sort(), 'One solution per exercise');
      for (const skill of technique) {
        assert.ok(lesson.tasks.some(task => task.skills.includes(skill) && task.format === 'recall'), 'Recall evidence for ' + skill);
        assert.ok(tasks.filter(task => task.skills.includes(skill) && task.format === 'code').length >= 2, 'Application evidence for ' + skill);
      }
    });
    counts.originals += lesson.tasks.length;
    counts.reviewVariants += lesson.variants.length;
    counts.references += lesson.references.length;
    counts.projects += Number(Boolean(lesson.project));
    coverage.push({ id: lesson.id, level: lesson.level, title: lesson.title, concepts: lesson.introduced, prerequisites: lesson.prerequisites,
      scored: lesson.tasks.length, review: lesson.variants.length, examples: lesson.examples.length, references: lesson.references.length, project: lesson.project?.title });

    for (const [i, example] of lesson.examples.entries()) {
      recordFailure(lesson.id + ' приклад ' + (i + 1), () => {
        assert.ok(ukrainian(example.title) && text(example.code) && example.trace.length && example.trace.every(ukrainian));
        assert.ok(own(example.expect, 'stdout') || own(example.expect, 'error'));
        const result = run({ code: example.code, stdin: example.stdin });
        assert.equal(result.status, example.expect.error ? 'error' : 'ok', JSON.stringify(result));
        if (example.expect.error) assert.equal(result.error?.type, example.expect.error);
        if (own(example.expect, 'stdout')) assert.equal(result.stdout, example.expect.stdout);
        counts.examples++;
      });
    }
    for (const task of tasks) recordFailure(task.id, () => {
      const group = lesson.tasks.includes(task) ? 'E' : 'R';
      assert.match(task.id, new RegExp('^' + lesson.id + '-' + group + '\\d{2}$'));
      assert.ok(!allTasks.has(task.id), 'Duplicate ID');
      allTasks.add(task.id);
      assert.ok(ukrainian(task.title) && ukrainian(task.prompt) && text(task.family) && typeof task.starter === 'string');
      assert.ok(formatKinds[task.format]?.includes(task.grade.kind), 'Format and grade mismatch');
      assert.ok(Array.isArray(task.prerequisites) && task.prerequisites.every(id => byId.has(id) && id < lesson.id));
      assert.ok(task.skills.length && task.skills.every(id => technique.has(id) || allSkills.has(id) || ((partial || selected.length) && /^L\d\d/.test(id) && id.slice(0,3) < lesson.id)));
      assert.ok(task.hints.length === 4 && task.hints.slice(0, 3).every(ukrainian) && text(task.hints[3]) && new Set(task.hints).size === 4);
      assert.ok(ukrainian(task.feedback.pass) && ukrainian(task.feedback.fail) && arrayOfText(task.examples));
      const solution = lesson.solutions[task.id];
      assert.ok(ukrainian(solution.explanation), 'Solution explanation');
      if (fixed.has(task.grade.kind)) {
        const { kind, options, answer } = task.grade;
        assert.deepEqual(solution.answer, answer);
        if (kind !== 'trace') {
          assert.ok(options.length >= (kind === 'choice' ? 2 : 3) && arrayOfText(options) && new Set(options).size === options.length);
          for (const index of Array.isArray(answer) ? answer : [answer]) assert.ok(Number.isInteger(index) && index >= 0 && index < options.length);
          if (kind === 'order') assert.equal(new Set(answer).size, options.length);
        } else assert.ok(text(answer));
        counts.fixedSolutions++;
      } else {
        assert.ok(text(solution.answer) && task.grade.cases.length > 0);
        if (task.grade.kind === 'function') assert.ok(text(task.grade.entry) && task.grade.cases.length >= 2, 'Function cases include more than one input');
        const caseNames = new Set();
        for (const sample of task.grade.cases) {
          assert.ok(text(sample.name) && !caseNames.has(sample.name));
          caseNames.add(sample.name);
          if (own(sample, 'entry')) assert.ok(task.grade.kind === 'function' && /^[a-z_][a-z_0-9]*$/iu.test(sample.entry));
          assert.ok(['expected','stdout','error','state'].some(key => own(sample,key)), 'Each case has an assertion');
        }
        const result = run({ code: solution.answer, grade: task.grade });
        assert.equal(result.status, 'ok', JSON.stringify(result));
        assert.equal(result.cases?.length, task.grade.cases.length);
        for (const entry of result.cases) assert.ok(entry.ok, JSON.stringify(entry));
        counts.pythonSolutions++;
        counts.pythonCases += result.cases.length;
      }
    });
  }
} finally {
  execute.destroy();
}
counts.levels = new Set(lessons.map(lesson => lesson.level)).size;
console.log(JSON.stringify({ ...counts, failed: errors.length, runtime: 'Pyodide 0.29.4 / Python 3.13.2 / NumPy 2.2.5' }, null, 2));
for (const error of errors) console.error(error);
if (errors.length) process.exitCode = 1;
else {
  if (!partial && !selected.length) {
    await writeFile(join(root, 'content', 'coverage.json'), JSON.stringify({ ...counts, capstoneSpecifications: 3, coverage }, null, 2) + '\n');
  }
}
