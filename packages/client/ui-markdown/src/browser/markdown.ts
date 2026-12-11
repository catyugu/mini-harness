import katex from './vendor/katex.ts';
import { Marked, type Token } from './vendor/marked.ts';
import purify from './vendor/purify.ts';

// Stop display math at paragraph and fence boundaries when its closer is still missing.
const blockMath =
  /^ {0,3}(?:\$\$(?!\$)((?:\\[^\n]|[^\\$\n]|\$(?!\$)|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\$\$|\\\[((?:\\(?!\])[^\n]|[^\\\n]|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\\\])[ \t]*(?:\n|$)/;
const inlineMath =
  /^(?:\$(?![\s$])((?:\\[^\n]|[^\\$`\n])+)(?<!\s)\$(?![\d$])|\\\(((?:\\(?!\))[^\n]|[^\\`\n])+)\\\))/;

export type MarkdownNode =
  | string
  | {
      kind: 'element';
      tag: string;
      attributes: Readonly<Record<string, string | boolean>>;
      children: readonly MarkdownNode[];
    }
  | { kind: 'fence'; language: string; code: string }
  | { kind: 'math'; html: string; display: boolean };
export interface MarkdownBlock {
  id: number;
  html: string;
  nodes: readonly MarkdownNode[];
}
const gfm = new Marked({
  gfm: true,
  renderer: {
    html({ text, block }) {
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return block ? '<p>' + escaped + '</p>\n' : escaped;
    },
  },
});
const isContent = (token: Token) => token.type !== 'space' && token.type !== 'def';

type Formula = { text: string; displayMode: boolean };
function fragment(html: string, formulas?: ReadonlyMap<string, Formula>): readonly MarkdownNode[] {
  const document = purify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'a',
      'blockquote',
      'br',
      'code',
      'del',
      'em',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'hr',
      'input',
      'li',
      'ol',
      'p',
      'pre',
      'strong',
      'table',
      'tbody',
      'td',
      'th',
      'thead',
      'tr',
      'ul',
    ],
    ALLOWED_ATTR: ['href', 'title', 'class', 'start'],
    ADD_ATTR: (attribute, tag) => tag === 'input' && ['type', 'checked', 'disabled'].includes(attribute),
    ALLOW_DATA_ATTR: false,
  });
  function read(node: ChildNode): MarkdownNode {
    if (!(node instanceof Element)) return node.textContent ?? '';
    const formula = formulas?.get(node.getAttribute('title') ?? '');
    if (formula) {
      try {
        return {
          kind: 'math',
          display: formula.displayMode,
          html: katex.renderToString(formula.text, {
            displayMode: formula.displayMode,
            trust: false,
            throwOnError: false,
            maxSize: 20,
            maxExpand: 200,
          }),
        };
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return formula.text;
      }
    }
    if (node.tagName === 'INPUT') {
      if (
        node.getAttribute('type') !== 'checkbox' ||
        !node.matches('li > input:first-child, li > p:first-child > input:first-child')
      )
        return '';
      return {
        kind: 'element',
        tag: 'input',
        attributes: {
          type: 'checkbox',
          checked: node.hasAttribute('checked'),
          disabled: true,
          readOnly: true,
        },
        children: [],
      };
    }
    if (node.tagName === 'PRE') {
      const code = node.querySelector(':scope > code');
      if (code)
        return {
          kind: 'fence',
          language: [...code.classList].find((name) => /^language-[\w+-]{1,40}$/.test(name))?.slice(9) ?? '',
          code: code.textContent ?? '',
        };
    }
    const attributes: Record<string, string> = {};
    for (const { name, value } of [...node.attributes]) if (name !== 'class') attributes[name] = value;
    if (node.tagName === 'A' && attributes.href) {
      attributes.target = '_blank';
      attributes.rel = 'noopener noreferrer';
    }
    return {
      kind: 'element',
      tag: node.tagName.toLowerCase(),
      attributes,
      children: [...node.childNodes].map(read),
    };
  }
  return [...document.childNodes].map(read);
}

function complete(text: string) {
  const marker = 'math-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  const formulas = new Map<string, Formula>();
  function placeholder(text: string, displayMode: boolean) {
    const key = marker + '-' + formulas.size;
    formulas.set(key, { text, displayMode });
    const tag = displayMode ? 'p' : 'em';
    return '<' + tag + ' title="' + key + '"></' + tag + '>';
  }
  const parser = new Marked({
    gfm: true,
    extensions: [
      {
        name: 'blockMath',
        level: 'block',
        start(src) {
          for (const opener of src.matchAll(/\n(?= {0,3}(?:\$\$|\\\[))/g)) {
            const index = opener.index + 1;
            if (blockMath.test(src.slice(index))) return index;
          }
        },
        tokenizer(src) {
          const match = blockMath.exec(src),
            text = match?.[1] ?? match?.[2];
          if (match && text !== undefined) return { type: 'blockMath', raw: match[0], text: text.trim() };
        },
        renderer: (token) => placeholder(token.text, true),
      },
      {
        name: 'inlineMath',
        level: 'inline',
        start: (src) => src.search(/\$|\\\(/),
        tokenizer(src) {
          if (this.lexer.state.inRawBlock) return;
          const match = inlineMath.exec(src);
          if (match) return { type: 'inlineMath', raw: match[0], text: match[1] ?? match[2] };
          const dollars = /^\$+/.exec(src);
          if (dollars) return { type: 'text', raw: dollars[0], text: dollars[0] };
        },
        renderer: (token) => placeholder(token.text, false),
      },
    ],
  });
  const html = parser.parser(parser.lexer(text));
  return { html, nodes: fragment(html, formulas) };
}

/** The parser retains immutable completed blocks and re-parses only the open streaming tail. */
export function createMarkdownBlocks() {
  let source = '',
    tail = '',
    streaming = false,
    trailingCR = false,
    revision: symbol | undefined;
  let nextId = 0,
    frozen: readonly MarkdownBlock[] = [],
    pending: readonly MarkdownBlock[] = [],
    snapshot: readonly MarkdownBlock[] = [];
  function reset() {
    source = tail = '';
    frozen = pending = snapshot = [];
    trailingCR = false;
  }
  return {
    update(text: string, live = false, nextRevision?: symbol): readonly MarkdownBlock[] {
      if (text === source && live === streaming && revision === nextRevision) return snapshot;
      if (nextRevision !== revision || live !== streaming || !text.startsWith(source)) reset();
      revision = nextRevision;
      streaming = live;
      if (!live) {
        source = text;
        snapshot = [{ id: nextId++, ...complete(text) }];
        return snapshot;
      }
      const added = text.slice(source.length);
      source = text;
      const start = trailingCR && added.startsWith('\n') ? 1 : 0;
      trailingCR = added.endsWith('\r');
      tail += added.slice(start).replace(/\r\n?/g, '\n');
      const tokens = gfm.lexer(tail, { ...gfm.defaults });
      let keepFrom = tokens.length;
      for (let remaining = 2, token; remaining > 0 && (token = tokens[keepFrom - 1]); ) {
        keepFrom--;
        if (isContent(token)) remaining--;
      }
      const next: MarkdownBlock[] = [];
      let offset = 0,
        frozenEnd = 0,
        frozenCount = 0;
      for (const [index, token] of tokens.entries()) {
        if (isContent(token)) {
          const html = gfm.parser([token]),
            prior = pending[next.length];
          next.push(
            prior?.html === html ? prior : { id: prior?.id ?? nextId++, html, nodes: fragment(html) },
          );
        }
        if (index >= keepFrom || offset === -1) continue;
        if (!tail.startsWith(token.raw, offset)) {
          offset = -1;
          continue;
        }
        offset += token.raw.length;
        if (tail[offset - 1] === '\n') {
          frozenEnd = offset;
          frozenCount = next.length;
        }
      }
      frozen = [...frozen, ...next.slice(0, frozenCount)];
      pending = next.slice(frozenCount);
      tail = tail.slice(frozenEnd);
      snapshot = [...frozen, ...pending];
      return snapshot;
    },
  };
}
