import type { PythonRequest, Runner, RunResult } from '../runtime-contract';

type WorkerReply = { id: number; type: 'executing' } |
  { id: number; type: 'result'; result: RunResult };
type Pending = { id: number; timer: ReturnType<typeof setTimeout>; complete(result: RunResult): void };

const BOOT_MS = 40_000;
const DEFAULT_RUN_MS = 5_000;
let worker: Worker | undefined;
let sequence = 0;
let pending: Pending | undefined;

function settle(result: RunResult, recycle: boolean) {
  const current = pending;
  pending = undefined;
  if (recycle) {
    worker?.terminate();
    worker = undefined;
  }
  if (!current) return;
  clearTimeout(current.timer);
  current.complete(result);
}

function failure(status: 'timeout' | 'stopped' | 'unavailable', message: string): RunResult {
  const type = { timeout: 'TimeoutError', stopped: 'Stopped', unavailable: 'RuntimeError' }[status];
  return { status, stdout: '', stderr: '', error: { type, message } };
}

function run(request: PythonRequest): Promise<RunResult> {
  if (pending) stop();
  return new Promise((complete) => {
    let active: Worker;
    try {
      active = worker ??= new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
        name: 'PyMaster Python',
      });
    } catch {
      complete(failure('unavailable', 'Браузер не зміг запустити середовище Python.'));
      return;
    }
    const id = ++sequence;
    const timer = setTimeout(() => {
      settle(failure('unavailable', 'Не вдалося завантажити локальне середовище або пакет Python.'), true);
    }, BOOT_MS);
    pending = { id, timer, complete };
    active.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (active !== worker || data.id !== pending?.id) return;
      if (data.type === 'executing') {
        clearTimeout(pending.timer);
        pending.timer = setTimeout(() => {
          settle(failure('timeout', 'Перевищено час виконання. Перевірте умову циклу та повторіть запуск.'), true);
        }, request.timeoutMs ?? DEFAULT_RUN_MS);
        return;
      }
      settle(data.result, data.result.status === 'limit' || data.result.status === 'unavailable');
    };
    const workerFailed = () => {
      if (active !== worker || pending?.id !== id) return;
      settle(failure('unavailable', 'Виконавець Python закрився. Спробуйте запустити код знову.'), true);
    };
    active.onerror = workerFailed;
    active.onmessageerror = workerFailed;
    try {
      active.postMessage({ request, id });
    } catch {
      workerFailed();
    }
  });
}

function stop() {
  if (!pending) return;
  settle(failure('stopped', 'Виконання зупинено.'), true);
}

export const runner: Runner = { run, stop };
