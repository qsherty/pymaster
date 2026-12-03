import { highlightPython } from './editor';
import { workspace } from './workspace';

type Child = Node | string | false | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  for (const child of children) if (child !== false && child != null) element.append(child);
  return element;
}

export function action(text: string, handler: () => void, className = 'button'): HTMLButtonElement {
  const button = el('button', className, text);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

export function inline(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const token of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
    if (token.startsWith('`') && token.endsWith('`')) fragment.append(pythonInline(token.slice(1, -1)));
    else if (token.startsWith('**') && token.endsWith('**')) fragment.append(el('strong', '', token.slice(2, -2)));
    else fragment.append(token);
  }
  return fragment;
}

export function pythonInline(source: string) {
  return highlightPython(source, workspace.state.betterComments);
}

export function pythonBlock(source: string, className = ''): HTMLPreElement {
  return el('pre', 'python-block' + (className ? ' ' + className : ''), pythonInline(source));
}

const pythonStart = /^(?:[ \t]*)(?:(?:async\s+)?def\s+\w+\(|(?:if|elif|while|for|with)\s+.*:\s*$|(?:try|else|finally):\s*$|(?:from\s+\w+\s+)?import\s+\w+|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\s*(?:[+\-*/%]?=(?!=)|\()|#\s)/u;
const looksLikePython = (block: string) => pythonStart.test(block.split(/\r?\n/u)[0] ?? '');

export function textBlock(text: string, className = 'prose'): HTMLDivElement {
  const wrapper = el('div', className);
  const blocks = text.split(/(\r?\n(?:[ \t]*\r?\n)+)/u);
  for (let index = 0; index < blocks.length; index += 2) {
    const block = blocks[index];
    if (!block.trim()) continue;
    if (looksLikePython(block)) {
      let source = block;
      while (index + 2 < blocks.length && looksLikePython(blocks[index + 2])) {
        source += blocks[index + 1] + blocks[index + 2];
        index += 2;
      }
      wrapper.append(pythonBlock(source, 'multiline'));
      continue;
    }
    const lines = block.split(/\r?\n/);
    if (lines.every(line => /^\s*[-•] /u.test(line))) {
      const list = el('ul');
      for (const line of lines) list.append(el('li', '', inline(line.replace(/^\s*[-•] /u, ''))));
      wrapper.append(list);
    } else {
      const paragraph = el('p', lines.length > 1 ? 'multiline' : '');
      lines.forEach((line, index) => {
        if (index) paragraph.append(el('br'));
        paragraph.append(inline(line));
      });
      wrapper.append(paragraph);
    }
  }
  return wrapper;
}

export function inputLabel<T extends HTMLElement>(name: string, control: T): HTMLLabelElement {
  return el('label', 'field', el('span', 'field-title', name), control);
}

export function textarea(value: string, label: string, change: (value: string) => void): HTMLTextAreaElement {
  const field = el('textarea', 'text-input');
  field.value = value;
  field.setAttribute('aria-label', label);
  field.addEventListener('input', () => change(field.value));
  return field;
}

export function download(name: string, text: string, contentType = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type: contentType }));
  const link = el('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
