import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import { bracketMatching, foldGutter, foldKeymap, getIndentUnit, indentOnInput, indentUnit, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { Compartment, EditorState, StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { bracketMarks, pythonHighlighting, pythonMarks } from './editor-syntax';
import { t } from '../i18n';
import './editor-theme.css';

export { highlightPython } from './editor-syntax';

const darkTheme = EditorView.theme({}, { dark: true });
const editorPhrases = () => EditorState.phrases.of(t('uk', 'en') === 'en' ? {} : {
  'Fold line': 'Згорнути блок', 'Unfold line': 'Розгорнути блок', 'folded code': 'Згорнутий код',
  'unfold': 'Розгорнути', 'Folded lines': 'Згорнуто рядки', 'Unfolded lines': 'Розгорнуто рядки', 'to': 'до',
  'Control character': 'Керівний символ',
});
const setErrorLine = StateEffect.define<number | undefined>();
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(ranges, transaction) {
    if (transaction.docChanged) ranges = Decoration.none;
    for (const effect of transaction.effects) {
      if (!effect.is(setErrorLine)) continue;
      const line = effect.value;
      ranges = line && Number.isInteger(line) && line > 0 && line <= transaction.state.doc.lines
        ? Decoration.set(Decoration.line({ class: 'pm-error-line' }).range(transaction.state.doc.line(line).from))
        : Decoration.none;
    }
    return ranges;
  },
  provide: field => EditorView.decorations.from(field),
});

function indentation(text: string, size: number, tabSize: number) {
  const units: { from: number; to: number; level: number }[] = [];
  let column = 0;
  let start = 0;
  let end = 0;
  while (text[end] === ' ' || text[end] === '\t') {
    column += text[end++] === '\t' ? tabSize - column % tabSize : 1;
    if (column % size === 0) {
      units.push({ from: start, to: end, level: Math.floor((column - 1) / size) });
      start = end;
    }
  }
  if (start < end) units.push({ from: start, to: end, level: Math.floor((column - 1) / size) });
  return units;
}

function indentDecorations(view: EditorView): Range<Decoration>[] {
  const { state } = view;
  const { doc, tabSize } = state;
  const indentSize = getIndentUnit(state);
  const tree = syntaxTree(state);
  const cursorLine = doc.lineAt(state.selection.main.head);
  const cursorIndent = indentation(cursorLine.text, indentSize, tabSize);
  const activeLevel = cursorIndent.at(-1)?.level;
  const firstToken = cursorLine.from + (cursorIndent.at(-1)?.to ?? 0);
  let block = tree.resolveInner(firstToken, 1);
  while (block.parent && block.name !== 'Body' && block.name !== 'MatchBody') block = block.parent;
  const blockFrom = block.name === 'Script' ? cursorLine.from : doc.lineAt(block.from).from;
  const blockTo = block.name === 'Script' ? cursorLine.to : block.to;
  const decorations: Range<Decoration>[] = [];
  let lastLine = 0;

  for (const { from, to } of view.visibleRanges) {
    for (let number = Math.max(lastLine + 1, doc.lineAt(from).number); number <= doc.lineAt(to).number; number++) {
      lastLine = number;
      const line = doc.line(number);
      const units = indentation(line.text, indentSize, tabSize);
      if (!units.length) continue;
      let stringContent = false;
      for (let node = tree.resolveInner(line.from, 1); node.parent; node = node.parent) {
        if (node.from < line.from && (node.name === 'String' || node.name === 'FormatString' || node.name === 'ContinuedString')) {
          stringContent = true;
          break;
        }
      }
      if (stringContent) continue;
      for (const unit of units) {
        const active = unit.level === activeLevel && line.from >= blockFrom && line.from <= blockTo;
        const className = 'pm-indent-' + (unit.level % 4) + (active ? ' pm-indent-active' : '');
        decorations.push(Decoration.mark({ class: className }).range(line.from + unit.from, line.from + unit.to));
      }
    }
  }
  return decorations;
}

function sourceDecorations(enhancedComments: boolean) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    private syntax: ReturnType<typeof pythonMarks>;

    constructor(view: EditorView) {
      this.syntax = this.read(view);
      this.decorations = this.render(view);
    }

    update(update: ViewUpdate) {
      const syntaxChanged = update.docChanged || syntaxTree(update.startState) !== syntaxTree(update.state);
      if (syntaxChanged) this.syntax = this.read(update.view);
      if (syntaxChanged || update.viewportChanged || update.selectionSet) this.decorations = this.render(update.view);
    }

    private read({ state }: EditorView) {
      return pythonMarks(syntaxTree(state), (from, to) => state.sliceDoc(from, to), enhancedComments);
    }

    private render(view: EditorView) {
      const cursor = view.state.selection.main.empty ? view.state.selection.main.head : undefined;
      const marks = [...this.syntax.marks, ...bracketMarks(this.syntax.brackets, cursor)]
        .filter(mark => view.visibleRanges.some(range => mark.from < range.to && mark.to > range.from))
        .map(({ from, to, className }) => Decoration.mark({ class: className }).range(from, to));
      return Decoration.set([...indentDecorations(view), ...marks], true);
    }
  }, { decorations: source => source.decorations });
}

export type EditorOptions = { fontSize?: number; enhancedComments?: boolean };
export type CodeEditor = {
  get(): string;
  replace(value: string): void;
  destroy(): void;
  focus(): void;
  setErrorLine(line?: number): void;
  setPreferences(options: EditorOptions): void;
};

function normalizedFontSize(size = 15) {
  return Number.isFinite(size) ? Math.max(11, Math.min(28, size)) : 15;
}

function editorAttributes(size: number) {
  return EditorView.editorAttributes.of({ class: 'pm-editor', style: '--pm-editor-font-size:' + size + 'px' });
}

export function mountEditor(parent: HTMLElement, label: string, value: string, change: (value: string) => void, run?: () => void, options: EditorOptions = {}): CodeEditor {
  const font = new Compartment();
  const comments = new Compartment();
  let fontSize = normalizedFontSize(options.fontSize);
  let enhancedComments = options.enhancedComments !== false;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: value,
      extensions: [
        python(), indentUnit.of('    '), EditorState.tabSize.of(4), editorPhrases(), lineNumbers(), foldGutter(), drawSelection(),
        highlightActiveLine(), highlightActiveLineGutter(), bracketMatching(), closeBrackets(), indentOnInput(),
        history(), darkTheme, syntaxHighlighting(pythonHighlighting), comments.of(sourceDecorations(enhancedComments)), errorLine,
        font.of(editorAttributes(fontSize)),
        EditorView.contentAttributes.of({
          'aria-label': label,
          'aria-description': t('Tab додає відступ, Shift+Tab зменшує відступ. Щоб вийти з редактора, натисни Escape, потім Tab.',
            'Tab indents and Shift+Tab unindents. Press Escape, then Tab to move focus out of the editor.'),
          autocapitalize: 'off',
          spellcheck: 'false',
        }),
        keymap.of([
          ...(run ? [{ key: 'Mod-Enter', run: () => { run(); return true; } }] : []),
          ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab,
        ]),
        EditorView.updateListener.of(update => { if (update.docChanged) change(update.state.doc.toString()); }),
      ],
    }),
  });
  return {
    get: () => view.state.doc.toString(),
    replace: (value) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } }),
    destroy: () => view.destroy(),
    focus: () => view.focus(),
    setErrorLine: line => view.dispatch({ effects: setErrorLine.of(line) }),
    setPreferences(options) {
      const effects: StateEffect<unknown>[] = [];
      const nextSize = options.fontSize === undefined ? fontSize : normalizedFontSize(options.fontSize);
      const nextComments = options.enhancedComments ?? enhancedComments;
      if (nextSize !== fontSize) effects.push(font.reconfigure(editorAttributes(nextSize)));
      if (nextComments !== enhancedComments) effects.push(comments.reconfigure(sourceDecorations(nextComments)));
      fontSize = nextSize;
      enhancedComments = nextComments;
      if (effects.length) view.dispatch({ effects });
    },
  };
}
