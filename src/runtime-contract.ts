import type { PythonGrade, Value } from './model';

export type PythonRequest = { code: string; stdin?: string[]; grade?: PythonGrade; packages?: string[]; timeoutMs?: number; learnerLineOffset?: number };
export type PythonError = { type: string; message: string; trace?: string; line?: number; syntax?: boolean };
export type CaseResult = { name: string; ok: boolean; expected?: Value; actual?: Value; detail?: string; error?: PythonError };
export type RunResult = { status: 'ok' | 'error' | 'timeout' | 'stopped' | 'limit' | 'unavailable'; stdout: string; stderr: string; error?: PythonError; cases?: CaseResult[] };
export type Runner = { run(request: PythonRequest): Promise<RunResult>; stop(): void };
