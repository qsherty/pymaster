import curriculum from '../course/curriculum.json';
import { language, languageEvent } from './i18n';
import type { AuthorLesson, Exercise, Lesson, Project, Reference } from './model';

type ExercisePresentation = Pick<Exercise, 'title' | 'prompt' | 'examples' | 'hints' | 'feedback'> & {
  options?: string[]; caseNames?: string[];
};
type LessonPresentation = Pick<Lesson, 'id' | 'title' | 'objectives' | 'reviewed' | 'mentor' | 'notes' | 'summary'> & {
  skills: string[];
  examples: Pick<Lesson['examples'][number], 'title' | 'trace'>[];
  references: (Pick<Reference, 'name' | 'types' | 'mutation' | 'applies' | 'keywords' | 'nonexample'> & {
    signatureText?: string; exampleText?: string;
  })[];
  exercises: Record<string, ExercisePresentation>;
  project?: Project;
};
const files = import.meta.glob<Lesson>('../content/lessons/*.json', { query: '?lesson', eager: true, import: 'default' });
const answers = import.meta.glob<AuthorLesson['solutions']>('../content/lessons/*.json', { query: '?answers', import: 'default' });
const localized = import.meta.glob<LessonPresentation>('../content/en/*.json', { query: '?en-lesson', eager: true, import: 'default' });
const explanations = import.meta.glob<Record<string, string>>('../content/en/*.json', { query: '?en-answers', import: 'default' });
const overlays = new Map(Object.values(localized).map(lesson => [lesson.id, lesson]));
const englishIntents: Record<string, Record<string, string>> = {
  L10: { 'Індекс': 'get the last element' },
  L12: { 'list.append()': 'add an element to a list', 'sum()': 'calculate the total' },
  L20: { 'str.split()': 'split text into words' },
  L22: { 'dict.items()': 'iterate over dictionary keys and values' },
};
const original = Object.values(files).sort((a, b) => a.id.localeCompare(b.id));
const originalExercises = new Map(original.flatMap(lesson => [...lesson.tasks, ...lesson.variants]).map(exercise => [exercise.id, exercise]));

function localizeExercise(exercise: Exercise, overlay?: ExercisePresentation): Exercise {
  if (!overlay) return exercise;
  const { title, prompt, examples, hints, feedback, options } = overlay;
  const grade = options && (exercise.grade.kind === 'choice' || exercise.grade.kind === 'order')
    ? { ...exercise.grade, options } : exercise.grade;
  return { ...exercise, title, prompt, examples, hints, feedback, grade };
}

function localizeLesson(lesson: Lesson): Lesson {
  const overlay = overlays.get(lesson.id);
  if (!overlay) return lesson;
  return {
    ...lesson,
    title: overlay.title, objectives: overlay.objectives, reviewed: overlay.reviewed,
    mentor: overlay.mentor, notes: overlay.notes, summary: overlay.summary,
    skills: lesson.skills.map((skill, index) => ({ ...skill, label: overlay.skills[index] })),
    examples: lesson.examples.map((example, index) => ({ ...example, ...overlay.examples[index] })),
    references: lesson.references.map((reference, index) => {
      const { signatureText, exampleText, ...presentation } = overlay.references[index];
      const translated = {
        ...reference, ...presentation,
        signature: signatureText ?? reference.signature,
        example: exampleText ?? reference.example,
      };
      const intent = englishIntents[lesson.id]?.[reference.name];
      return intent ? { ...translated, keywords: [...translated.keywords, intent] } : translated;
    }),
    tasks: lesson.tasks.map(exercise => localizeExercise(exercise, overlay.exercises[exercise.id])),
    variants: lesson.variants.map(exercise => localizeExercise(exercise, overlay.exercises[exercise.id])),
    project: overlay.project ?? lesson.project,
  };
}

const english = original.map(localizeLesson);
const englishExercises = new Map(english.flatMap(lesson => [...lesson.tasks, ...lesson.variants]).map(exercise => [exercise.id, exercise]));
const englishOutline = curriculum.map(lesson => ({ ...lesson, title: overlays.get(lesson.id)?.title ?? lesson.title }));
const ukrainianLevels = [
  'Перші кроки', 'Функції як інструменти', 'Логічні рішення', 'Колекції та адресація',
  'Структури, що зберігають форму', 'Повторення та алгоритми', 'Мова текстових даних',
  'Словники та структуровані дані', 'Бібліотеки й нові типи', 'Від задачі до програми', 'Самостійна розробка',
];
const englishLevels = [
  'First steps', 'Functions as tools', 'Logical decisions', 'Collections and indexing',
  'Structured data', 'Loops and algorithms', 'Working with text',
  'Dictionaries and records', 'Libraries and new types', 'From problem to program', 'Independent development',
];

export let lessons = original;
export let courseOutline = curriculum;
export let levelNames = ukrainianLevels;
function synchronize() {
  const useEnglish = language() === 'en';
  lessons = useEnglish ? english : original;
  courseOutline = useEnglish ? englishOutline : curriculum;
  levelNames = useEnglish ? englishLevels : ukrainianLevels;
}
synchronize();
if (typeof window !== 'undefined') window.addEventListener(languageEvent, synchronize);

export function getExercise(id: string): Exercise | undefined {
  return (language() === 'en' ? englishExercises : originalExercises).get(id);
}

export async function getSolution(exerciseId: string) {
  const file = '/' + exerciseId.slice(1, 3) + '.json';
  const solution = (await answers['../content/lessons' + file]?.())?.[exerciseId];
  if (!solution || language() === 'uk') return solution;
  const explanation = (await explanations['../content/en' + file]?.())?.[exerciseId];
  return explanation ? { ...solution, explanation } : solution;
}

export function translatedCaseName(exerciseId: string, canonicalName: string) {
  if (language() === 'uk') return canonicalName;
  const exercise = originalExercises.get(exerciseId);
  if (!exercise || !('cases' in exercise.grade)) return canonicalName;
  const index = exercise.grade.cases.findIndex(item => item.name === canonicalName);
  return overlays.get(exerciseId.slice(0, 3))?.exercises[exerciseId]?.caseNames?.[index] ?? canonicalName;
}
