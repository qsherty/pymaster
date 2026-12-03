import type { PyodideAPI } from 'pyodide';
import type { PythonRequest, RunResult } from '../runtime-contract';
import executor from './executor.py?raw';

type Message = { id: number; request: PythonRequest };
const scope = self as unknown as DedicatedWorkerGlobalScope;
let boot: Promise<PyodideAPI> | undefined;
let numpy: Promise<void> | undefined;

async function initialize(): Promise<PyodideAPI> {
  const indexURL = new URL('/python/', scope.location.origin).href;
  const moduleUrl = new URL('pyodide.mjs', indexURL).href;
  const { loadPyodide } = await import(/* @vite-ignore */ moduleUrl) as typeof import('pyodide');
  const pyodide = await loadPyodide({
    indexURL,
    packageBaseUrl: indexURL,
    jsglobals: Object.freeze(Object.create(null)),
  });
  pyodide.runPython(executor);
  return pyodide;
}

scope.addEventListener('message', async ({ data }: MessageEvent<Message>) => {
  const { id, request } = data;
  try {
    const pyodide = await (boot ??= initialize());
    const payload = JSON.stringify(request);
    if (request.packages?.includes('numpy') || /\bnumpy\b/u.test(payload) || payload.includes('"$ndarray"')) {
      numpy ??= pyodide.loadPackage('numpy').then(() => undefined);
      await numpy;
    }
    scope.postMessage({ id, type: 'executing' });
    const execute = pyodide.globals.get('_pymaster_execute');
    try {
      const result: RunResult = JSON.parse(execute(payload));
      scope.postMessage({ id, type: 'result', result });
    } finally {
      execute.destroy();
    }
  } catch (error) {
    scope.postMessage({
      id,
      type: 'result',
      result: {
        status: 'unavailable', stdout: '', stderr: '',
        error: { type: 'RuntimeError', message: error instanceof Error ? error.message : String(error) },
      } satisfies RunResult,
    });
  }
});
