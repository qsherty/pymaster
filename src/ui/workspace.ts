import type { RunResult } from '../runtime-contract';

export type ConsoleRecord = { mode: 'run' | 'check'; result: RunResult; source: string };
type WorkspaceState = {
  view: 'home' | 'learning' | 'playground';
  sidebarCollapsed: boolean;
  expandedLevels: number[];
  editorFontSize: number;
  betterComments: boolean;
  playground: { code: string; stdin: string };
  scrolls: Record<string, number>;
  outputs: Record<string, ConsoleRecord>;
};

const key = 'pymaster.workspace.v1';
const maxOutputCharacters = 420_000;
const statuses = ['ok', 'error', 'timeout', 'stopped', 'limit', 'unavailable'];
const hasOwn = (object: object, name: string) => Object.hasOwn(object, name);
const shape = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fresh(): WorkspaceState {
  return {
    view: 'home', sidebarCollapsed: false, expandedLevels: [],
    editorFontSize: 15, betterComments: true, playground: { code: '', stdin: '' },
    scrolls: {}, outputs: {},
  };
}

function validConsole(value: unknown): value is ConsoleRecord {
  if (!shape(value) || !['run', 'check'].includes(String(value.mode)) || typeof value.source !== 'string' || !shape(value.result)) return false;
  const { status, stdout, stderr, cases, error } = value.result;
  return statuses.includes(String(status)) && typeof stdout === 'string' && typeof stderr === 'string' &&
    (cases === undefined || (Array.isArray(cases) && cases.every(item => shape(item) && typeof item.ok === 'boolean' && typeof item.name === 'string'))) &&
    (error === undefined || (shape(error) && typeof error.type === 'string' && typeof error.message === 'string'));
}

function restore(): WorkspaceState {
  const state = fresh();
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!shape(stored)) return state;
    if (stored.view === 'learning' || stored.view === 'playground') state.view = stored.view;
    if (typeof stored.sidebarCollapsed === 'boolean') state.sidebarCollapsed = stored.sidebarCollapsed;
    if (typeof stored.betterComments === 'boolean') state.betterComments = stored.betterComments;
    if (typeof stored.editorFontSize === 'number' && Number.isInteger(stored.editorFontSize) && stored.editorFontSize >= 12 && stored.editorFontSize <= 22) {
      state.editorFontSize = stored.editorFontSize;
    }
    if (Array.isArray(stored.expandedLevels)) {
      state.expandedLevels = [...new Set(stored.expandedLevels.filter(level => Number.isInteger(level) && level >= 1 && level <= 11))];
    }
    if (shape(stored.playground) && typeof stored.playground.code === 'string' && typeof stored.playground.stdin === 'string') {
      state.playground = { code: stored.playground.code, stdin: stored.playground.stdin };
    }
    if (shape(stored.scrolls)) {
      state.scrolls = Object.fromEntries(Object.entries(stored.scrolls).filter((entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0));
    }
    if (shape(stored.outputs)) {
      state.outputs = Object.fromEntries(Object.entries(stored.outputs).filter((entry): entry is [string, ConsoleRecord] => validConsole(entry[1])));
    }
  } catch {
    // Optional presentation state can be rebuilt while course progress remains in its own storage key.
  }
  return state;
}

const state = restore();

function save() {
  try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* Still available for this tab. */ }
}

export const workspace = {
  state,
  update(patch: Partial<WorkspaceState>) {
    Object.assign(state, patch);
    save();
  },
  setScroll(id: string, scroll: number) {
    if (!Number.isFinite(scroll) || scroll < 0 || (hasOwn(state.scrolls, id) && state.scrolls[id] === scroll)) return;
    state.scrolls = { ...state.scrolls, [id]: scroll };
    save();
  },
  setOutput(id: string, value: ConsoleRecord) {
    const ordered = new Map(Object.entries(state.outputs));
    ordered.delete(id);
    ordered.set(id, value);
    const kept: [string, ConsoleRecord][] = [];
    let length = 0;
    for (const entry of [...ordered].reverse()) {
      const size = JSON.stringify(entry).length;
      if (kept.length && length + size > maxOutputCharacters) break;
      kept.push(entry);
      length += size;
    }
    state.outputs = Object.fromEntries(kept.reverse());
    save();
  },
  clearLearning() {
    const playground = state.outputs.playground;
    state.outputs = playground ? { playground } : {};
    state.scrolls = {};
    save();
  },
};
