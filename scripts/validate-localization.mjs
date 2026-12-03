import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
const json = name => JSON.parse(read(name));
const filenames = directory => readdirSync(new URL(directory, root)).filter(name => /^\d{2}\.json$/.test(name)).sort();
const lessonFiles = filenames('content/lessons/');
assert.deepEqual(filenames('content/en/'), lessonFiles, 'Both languages must cover the same lessons.');

const counts = { lessons: 0, exercises: 0, references: 0, projects: 0, messages: 0 };
const proseOrder = new Set(['L25-E03', 'L27-E08']);
const referenceProse = {
  'L25.0': ['exampleText'],
  'L27.0': ['signatureText'],
  'L28.0': ['signatureText'],
  'L30.0': ['signatureText', 'exampleText'],
};
const problems = [];
function check(ok, location, description) {
  if (!ok) problems.push(`${location}: ${description}`);
}
function text(value, location) {
  check(typeof value === 'string' && !!value.trim(), location, 'missing or empty translation');
  if (typeof value === 'string') {
    check(!/ZZ\s*X\s*\d+\s*X\s*ZZ/iu.test(value), location, 'translation placeholder left behind');
  }
}
function shape(canonical, translated, location) {
  if (typeof canonical === 'string') {
    text(translated, location);
  } else if (Array.isArray(canonical)) {
    if (location.endsWith('.keywords')) {
      check(Array.isArray(translated) && !!translated.length, location, 'reference search terms are missing');
      if (Array.isArray(translated)) translated.forEach((value, i) => text(value, location + '[' + i + ']'));
      return;
    }
    check(Array.isArray(translated) && translated.length === canonical.length, location, 'array length differs from the canonical source');
    canonical.forEach((value, i) => shape(value, translated?.[i], `${location}[${i}]`));
  } else {
    check(!!translated && typeof translated === 'object' && !Array.isArray(translated), location, 'missing presentation object');
    const keys = Object.keys(canonical);
    for (const key of Object.keys(translated ?? {})) {
      check(keys.includes(key), `${location}.${key}`, 'unexpected override of canonical data');
    }
    for (const key of keys) shape(canonical[key], translated?.[key], `${location}.${key}`);
  }
}
function fields(record, keys) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
}

for (const file of lessonFiles) {
  const lesson = json('content/lessons/' + file);
  const en = json('content/en/' + file);
  const exercises = Object.fromEntries([...lesson.tasks, ...lesson.variants].map(exercise => {
    const presentation = {
      ...fields(exercise, ['title', 'prompt', 'examples', 'hints', 'feedback']),
      explanation: lesson.solutions[exercise.id].explanation,
    };
    if (exercise.grade.kind === 'choice' || proseOrder.has(exercise.id)) {
      presentation.options = exercise.grade.options;
      exercise.grade.options.forEach((option, index) => {
        if (/^[a-z_][\w.]*\(.*\)$|^(?:if|for|while|return)\s/iu.test(option.trim())) {
          check(en.exercises[exercise.id]?.options?.[index] === option, `${exercise.id}.options[${index}]`, 'executable option changed');
        }
      });
    }
    if ('cases' in exercise.grade) presentation.caseNames = exercise.grade.cases.map(item => item.name);
    return [exercise.id, presentation];
  }));
  const presentation = {
    ...fields(lesson, ['id', 'title', 'objectives', 'reviewed', 'mentor', 'notes', 'summary']),
    skills: lesson.skills.map(skill => skill.label),
    examples: lesson.examples.map(example => fields(example, ['title', 'trace'])),
    references: lesson.references.map((reference, index) => ({
      ...fields(reference, ['name', 'types', 'mutation', 'applies', 'keywords', 'nonexample']),
      ...Object.fromEntries((referenceProse[lesson.id + '.' + index] ?? []).map(key => [key, key])),
    })),
    exercises,
  };
  if (lesson.project) presentation.project = lesson.project;
  check(en.id === lesson.id, file, 'canonical lesson ID changed');
  shape(presentation, en, lesson.id);
  counts.lessons++;
  counts.exercises += Object.keys(exercises).length;
  counts.references += lesson.references.length;
  counts.projects += Number(!!lesson.project);
}

const dictionaryFile = 'src/ui/messages.ts';
const dictionary = ts.createSourceFile(dictionaryFile, read(dictionaryFile), ts.ScriptTarget.Latest, true);
const english = dictionary.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
  .find(declaration => declaration.name.getText(dictionary) === 'english')?.initializer;
assert.ok(english && ts.isAsExpression(english) && ts.isObjectLiteralExpression(english.expression), 'English interface dictionary is missing.');
const keys = new Set();
for (const property of english.expression.properties) {
  const key = property.name?.text;
  check(key && !keys.has(key), dictionaryFile, 'missing or duplicate message key');
  check(property.initializer && ts.isStringLiteral(property.initializer), key, 'expected a single English message string');
  text(property.initializer?.text, key);
  keys.add(key);
}
counts.messages = keys.size;
for (const file of readdirSync(new URL('src/ui/', root)).filter(name => name.endsWith('.ts'))) {
  const location = 'src/ui/' + file;
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'msg') {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteral(arg)) check(keys.has(arg.text), location, 'unknown message ' + arg.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(location, read(location), ts.ScriptTarget.Latest, true));
}

console.log(JSON.stringify(counts, null, 2));
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
