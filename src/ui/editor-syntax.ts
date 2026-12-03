import { pythonLanguage } from '@codemirror/lang-python';
import { HighlightStyle, type syntaxTree } from '@codemirror/language';
import { highlightTree, tags } from '@lezer/highlight';

type PythonTree = ReturnType<typeof syntaxTree>;
type PythonNode = ReturnType<PythonTree['resolveInner']>;
export type CodeMark = { from: number; to: number; className: string };
type Bracket = { from: number; to: number; char: string; level: number; mate?: number; invalid?: boolean };

export const pythonHighlighting = HighlightStyle.define([
  { tag: tags.keyword, class: 'pm-python-keyword' },
  { tag: tags.controlKeyword, class: 'pm-python-control' },
  { tag: tags.moduleKeyword, class: 'pm-python-control' },
  { tag: tags.definitionKeyword, class: 'pm-python-keyword' },
  { tag: tags.modifier, class: 'pm-python-keyword' },
  { tag: tags.variableName, class: 'pm-python-variable' },
  { tag: tags.function(tags.variableName), class: 'pm-python-function' },
  { tag: tags.function(tags.definition(tags.variableName)), class: 'pm-python-definition' },
  { tag: tags.definition(tags.className), class: 'pm-python-class' },
  { tag: tags.propertyName, class: 'pm-python-attribute' },
  { tag: tags.function(tags.propertyName), class: 'pm-python-method' },
  { tag: [tags.string, tags.special(tags.string)], class: 'pm-python-string' },
  { tag: tags.escape, class: 'pm-python-escape' },
  { tag: tags.number, class: 'pm-python-number' },
  { tag: tags.bool, class: 'pm-python-boolean' },
  { tag: tags.null, class: 'pm-python-none' },
  { tag: [tags.comment, tags.lineComment], class: 'pm-python-comment' },
  { tag: [tags.operator, tags.operatorKeyword], class: 'pm-python-operator' },
  { tag: [tags.punctuation, tags.separator], class: 'pm-python-punctuation' },
  { tag: tags.meta, class: 'pm-python-class' },
  { tag: tags.invalid, class: 'pm-python-invalid' },
]);

const builtins = new Set([
  'abs', 'aiter', 'all', 'anext', 'any', 'ascii', 'bin', 'bool', 'breakpoint', 'bytearray', 'bytes',
  'callable', 'chr', 'classmethod', 'compile', 'complex', 'delattr', 'dict', 'dir', 'divmod',
  'enumerate', 'eval', 'exec', 'filter', 'float', 'format', 'frozenset', 'getattr', 'globals',
  'hasattr', 'hash', 'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass', 'iter',
  'len', 'list', 'locals', 'map', 'max', 'memoryview', 'min', 'next', 'object', 'oct', 'open',
  'ord', 'pow', 'print', 'property', 'range', 'repr', 'reversed', 'round', 'set', 'setattr',
  'slice', 'sorted', 'staticmethod', 'str', 'sum', 'super', 'tuple', 'type', 'vars', 'zip',
]);

const opens = new Map<string, string>([['(', ')'], ['[', ']'], ['{', '}']]);
const closes = new Set(opens.values());
const tupleTarget = new Set(['TupleExpression', 'ArrayExpression', 'ParenthesizedExpression']);
const parametersAfter = new Set(['(', ',', '*', '**']);

function isParameter(node: PythonNode) {
  return node.parent?.name === 'ParamList' && (!node.prevSibling || parametersAfter.has(node.prevSibling.name));
}

function nextHas(node: PythonNode, term: string): boolean {
  for (let next = node.nextSibling; next; next = next.nextSibling) if (next.name === term) return true;
  return false;
}

// Recognizes visible declarations conservatively. Runtime bindings and scope resolution remain Python's job.
function isBinding(node: PythonNode): boolean {
  if (isParameter(node)) return true;
  let target = node;
  while (target.parent && tupleTarget.has(target.parent.name)) target = target.parent;
  switch (target.parent?.name) {
    case 'FunctionDefinition': return node.prevSibling?.name === 'def';
    case 'ClassDefinition': return node.prevSibling?.name === 'class';
    case 'AssignStatement': return nextHas(target, 'AssignOp');
    case 'UpdateStatement': return nextHas(target, 'UpdateOp');
    case 'ForStatement': return nextHas(target, 'in');
    case 'ImportStatement': return true;
    case 'WithStatement':
    case 'TryStatement': return target.prevSibling?.name === 'as';
    default: return false;
  }
}

function commentClass(source: string) {
  const content = source.slice(1).trimStart();
  if (content.startsWith('!')) return 'pm-python-comment-alert';
  if (content.startsWith('?')) return 'pm-python-comment-question';
  if (content.startsWith('TODO:')) return 'pm-python-comment-todo';
  if (content.startsWith('*')) return 'pm-python-comment-important';
  return '';
}

export function pythonMarks(tree: PythonTree, getText: (from: number, to: number) => string, enhancedComments: boolean) {
  const marks: CodeMark[] = [];
  const brackets: Bracket[] = [];
  const stack: Bracket[] = [];
  const builtinCalls: CodeMark[] = [];
  const visibleBindings = new Set<string>();
  tree.iterate({
    enter(node) {
      if (node.name === 'VariableName') {
        const parent = node.node.parent;
        const name = getText(node.from, node.to);
        if (builtins.has(name) && isBinding(node.node)) visibleBindings.add(name);
        if (isParameter(node.node) || (parent?.name === 'ArgList' && node.node.nextSibling?.name === 'AssignOp')) {
          marks.push({ from: node.from, to: node.to, className: 'pm-python-parameter' });
        } else if (parent?.name === 'CallExpression' && builtins.has(name)) {
          builtinCalls.push({ from: node.from, to: node.to, className: 'pm-python-builtin' });
        }
      } else if (node.name === 'Comment' && enhancedComments) {
        const className = commentClass(getText(node.from, node.to));
        if (className) marks.push({ from: node.from, to: node.to, className });
      } else if (node.name === ':' && node.to > node.from) {
        marks.push({ from: node.from, to: node.to, className: 'pm-python-punctuation' });
      } else if (node.to === node.from + 1 && (opens.has(node.name) || closes.has(node.name))) {
        const top = stack.at(-1);
        const token: Bracket = { from: node.from, to: node.to, char: node.name, level: stack.length };
        if (node.node.parent?.type.isError) {
          token.invalid = true;
        } else if (opens.has(node.name)) {
          stack.push(token);
        } else if (top && opens.get(top.char) === token.char) {
          stack.pop();
          token.level = top.level;
          token.mate = top.from;
          top.mate = token.from;
        } else {
          token.invalid = true;
        }
        brackets.push(token);
      }
    },
  });
  for (const call of builtinCalls) {
    if (!visibleBindings.has(getText(call.from, call.to))) marks.push(call);
  }
  return { marks, brackets };
}

export function bracketMarks(brackets: readonly Bracket[], cursor?: number): CodeMark[] {
  let nearest: Bracket | undefined;
  if (cursor !== undefined) {
    nearest = brackets.find(bracket => bracket.from === cursor && bracket.mate !== undefined) ??
      brackets.find(bracket => bracket.to === cursor && bracket.mate !== undefined);
    if (!nearest) {
      for (const token of brackets) {
        if (token.from >= cursor) break;
        if (token.mate !== undefined && token.mate >= cursor) nearest = token;
      }
    }
  }
  return brackets.map(({ from, to, level, mate, invalid }) => {
    const active = nearest && (nearest.from === from || nearest.mate === from);
    return {
      from,
      to,
      className: 'pm-bracket-' + (level % 3) +
        (mate === undefined ? (invalid ? ' pm-bracket-unmatched pm-bracket-invalid' : ' pm-bracket-unmatched') : '') +
        (active ? ' pm-bracket-active' : ''),
    };
  });
}

export function highlightPython(code: string, enhancedComments = true): HTMLElement {
  const tree = pythonLanguage.parser.parse(code);
  const base: CodeMark[] = [];
  highlightTree(tree, pythonHighlighting, (from, to, className) => base.push({ from, to, className }));
  const { marks, brackets } = pythonMarks(tree, (from, to) => code.slice(from, to), enhancedComments);
  const extra = [...marks, ...bracketMarks(brackets)].sort((a, b) => a.from - b.from);
  const highlighted = document.createElement('code');
  highlighted.className = 'pm-python-code';
  let pos = 0;
  let baseIndex = 0;
  let extraIndex = 0;
  while (pos < code.length) {
    while (base[baseIndex]?.to <= pos) baseIndex++;
    while (extra[extraIndex]?.to <= pos) extraIndex++;
    const currentBase = base[baseIndex];
    const currentExtra = extra[extraIndex];
    const fromBase = currentBase && currentBase.from <= pos;
    const fromExtra = currentExtra && currentExtra.from <= pos;
    const end = Math.min(
      fromBase ? currentBase.to : currentBase?.from ?? code.length,
      fromExtra ? currentExtra.to : currentExtra?.from ?? code.length,
    );
    const classes = [fromBase && currentBase.className, fromExtra && currentExtra.className].filter(Boolean);
    const text = code.slice(pos, end);
    if (classes.length) {
      const span = document.createElement('span');
      span.className = classes.join(' ');
      span.textContent = text;
      highlighted.append(span);
    } else {
      highlighted.append(text);
    }
    pos = end;
  }
  return highlighted;
}
