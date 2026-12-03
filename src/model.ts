export type Value = null | boolean | number | string | Value[] | { [key: string]: Value };
export type TestCase = {
  name: string; setup?: string; stdin?: string[]; entry?: string; args?: Value[]; kwargs?: Record<string, Value>;
  expected?: Value; stdout?: string; error?: string; state?: Record<string, Value>;
};
export type PythonGrade = {
  kind: 'output' | 'state' | 'expression' | 'function';
  entry?: string; syntax?: string[]; tolerance?: number; strictOutput?: boolean; cases: TestCase[];
};
export type Grade = PythonGrade | { kind: 'choice'; options: string[]; answer: number } |
  { kind: 'order'; options: string[]; answer: number[] } |
  { kind: 'trace'; answer: string; equivalents?: string[] };
export type Example = { title: string; code: string; trace: string[]; expect: Pick<TestCase, 'stdout' | 'error'>; stdin?: string[] };
export type Reference = { name: string; signature: string; types: string; mutation: string; applies: string; keywords: string[]; example: string; nonexample?: string };
export type Exercise = {
  id: string; title: string; prompt: string; format: 'prediction' | 'recall' | 'code' | 'choice' | 'order' | 'trace';
  family: string; skills: string[]; prerequisites: string[]; starter: string; examples: string[];
  grade: Grade; hints: [string, string, string, string]; feedback: { pass: string; fail: string };
};
export type Project = { title: string; length: string; prompt: string; checks: string[] };
export type Lesson = {
  id: string; level: number; title: string; prerequisites: string[]; objectives: string[];
  introduced: string[]; reviewed: string[]; skills: { id: string; label: string }[];
  duration: number; extension?: boolean; mentor: Record<'purpose'|'syntax'|'choice'|'trace'|'repair', string>;
  examples: Example[]; references: Reference[]; notes: string[]; tasks: Exercise[]; variants: Exercise[];
  checkpoint: string[]; summary: string; project?: Project;
};
export type AuthorLesson = Lesson & { solutions: Record<string, { answer: string | number | number[]; explanation: string }> };
