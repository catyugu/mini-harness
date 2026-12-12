import { actionFeedbackMs, fileTypeIcon } from '@mini-harness/ui-primitives';
import katex from './vendor/katex.ts';
import { Marked, type Token } from './vendor/marked.ts';
import purify from './vendor/purify.ts';
import type { LocaleFace } from '@mini-harness/ui-slots/browser/api';
import type { MarkdownRenderer, MarkdownLinkPath } from './api.ts';

// Stop display math at paragraph and fence boundaries when its closer is still missing.
const blockMath =
  /^ {0,3}(?:\$\$(?!\$)((?:\\[^\n]|[^\\$\n]|\$(?!\$)|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\$\$|\\\[((?:\\(?!\])[^\n]|[^\\\n]|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\\\])[ \t]*(?:\n|$)/;
const inlineMath =
  /^(?:\$(?![\s$])((?:\\[^\n]|[^\\$`\n])+)(?<!\s)\$(?![\d$])|\\\(((?:\\(?!\))[^\n]|[^\\`\n])+)\\\))/;

function markdownLabels(text: (value: { en: string; zh: string }) => string) {
  return {
    table: text({ en: 'Markdown table', zh: 'Markdown 表格' }),
    code: text({ en: 'Code', zh: '代码' }),
    copy: text({ en: 'Copy', zh: '复制' }),
    copied: text({ en: 'Copied', zh: '已复制' }),
    copyUnavailable: text({ en: 'Copy unavailable', zh: '无法复制' }),
  };
}

type MarkdownLabels = ReturnType<typeof markdownLabels>;

const gfm = new Marked({
  gfm: true,
  renderer: {
    html({ text, block }) {
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return block ? '<p>' + escaped + '</p>\n' : escaped;
    },
  },
});
const mutableBlocks = 2;

interface RenderedBlock {
  html: string;
  nodes: ChildNode[];
  lifetime: AbortController;
}

function isContent(token: Token) {
  return token.type !== 'space' && token.type !== 'def';
}

/** One owner for locale, complete content, incremental tail and DOM lifetimes. */
export function createMarkdownRenderer(
  target: HTMLElement,
  locale: Pick<LocaleFace, 'resolveText' | 'subscribe'>,
  signal: AbortSignal,
  linkPath?: MarkdownLinkPath,
): MarkdownRenderer {
  signal.throwIfAborted();
  target.classList.add('markdown');
  let labels = markdownLabels(locale.resolveText.bind(locale));
  let source = '',
    tail = '';
  let streaming = true,
    trailingCR = false;
  let blocks: RenderedBlock[] = [];
  let lifetime = new AbortController();
  let contentSignal = AbortSignal.any([signal, lifetime.signal]);
  function clear() {
    lifetime.abort();
    lifetime = new AbortController();
    contentSignal = AbortSignal.any([signal, lifetime.signal]);
    tail = '';
    trailingCR = false;
    blocks = [];
    target.replaceChildren();
  }
  function reset() {
    if (signal.aborted) return;
    source = '';
    streaming = true;
    clear();
  }
  function render(text: string) {
    if (signal.aborted) return;
    source = text;
    streaming = false;
    clear();
    const marker = 'math-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const formulas = new Map<string, { text: string; displayMode: boolean }>();
    function placeholder(text: string, displayMode: boolean) {
      const title = `${marker}-${formulas.size}`;
      formulas.set(title, { text, displayMode });
      const tag = displayMode ? 'p' : 'em';
      return `<${tag} title="${title}"></${tag}>`;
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
            const match = blockMath.exec(src);
            const text = match?.[1] ?? match?.[2];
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
            // Keep dollar runs intact so a display opener is not split into inline math.
            const dollars = /^\$+/.exec(src);
            if (dollars) return { type: 'text', raw: dollars[0], text: dollars[0] };
          },
          renderer: (token) => placeholder(token.text, false),
        },
      ],
    });
    const fragment = markdownFragment(parser.parser(parser.lexer(text)), labels, contentSignal, linkPath);
    for (const placeholder of fragment.querySelectorAll(`[title^="${marker}-"]`)) {
      const formula = formulas.get(placeholder.getAttribute('title') ?? '');
      if (!formula) continue;
      const { text, displayMode } = formula;
      const math = document.createElement(displayMode ? 'div' : 'span');
      if (displayMode) math.className = 'markdown-math';
      try {
        katex.render(text, math, {
          displayMode,
          trust: false,
          throwOnError: false,
          maxSize: 20,
          maxExpand: 200,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        math.classList.add('katex-error');
        math.textContent = text;
      }
      placeholder.replaceWith(math);
    }
    target.replaceChildren(fragment);
  }
  function append(text: string) {
    if (signal.aborted) return;
    if (!streaming) reset();
    source += text;
    if (!text) return;
    const start = trailingCR && text.startsWith('\n') ? 1 : 0;
    trailingCR = text.endsWith('\r');
    const added = text.slice(start).replace(/\r\n?/g, '\n');
    if (!added) return;
    tail += added;
    const tokens = gfm.lexer(tail, { ...gfm.defaults });
    let keepFrom = tokens.length;
    for (let remaining = mutableBlocks, token; remaining > 0 && (token = tokens[keepFrom - 1]); ) {
      keepFrom--;
      if (isContent(token)) remaining--;
    }
    const next: RenderedBlock[] = [];
    const fragment = document.createDocumentFragment();
    let matched = 0;
    function renderBlock(html: string) {
      const previous = blocks[next.length];
      if (next.length === matched && previous?.html === html) {
        next.push(previous);
        matched++;
        return;
      }
      const lifetime = new AbortController();
      const block = markdownFragment(
        html,
        labels,
        AbortSignal.any([contentSignal, lifetime.signal]),
        linkPath,
      );
      next.push({ html, nodes: [...block.childNodes], lifetime });
      fragment.append(block);
    }
    let offset = 0;
    let frozenEnd = 0;
    let frozenBlocks = 0;
    for (const [index, token] of tokens.entries()) {
      if (isContent(token)) renderBlock(gfm.parser([token]));
      if (index >= keepFrom || offset === -1) continue;

      // Marked can rewrite raw text while combining tokens. Verify each source span.
      if (!tail.startsWith(token.raw, offset)) {
        offset = -1;
        continue;
      }
      offset += token.raw.length;
      if (tail[offset - 1] === '\n') {
        frozenEnd = offset;
        frozenBlocks = next.length;
      }
    }
    for (const block of blocks.slice(matched)) {
      block.lifetime.abort();
      for (const node of block.nodes) node.remove();
    }
    target.append(fragment);
    tail = tail.slice(frozenEnd);
    blocks = next.slice(frozenBlocks);
  }
  const release = locale.subscribe(() => {
    labels = markdownLabels(locale.resolveText.bind(locale));
    const text = source;
    if (streaming) {
      reset();
      append(text);
    } else render(text);
  });
  signal.addEventListener(
    'abort',
    () => {
      release();
      lifetime.abort();
      source = tail = '';
      blocks = [];
      target.replaceChildren();
    },
    { once: true },
  );
  return { render, append, reset };
}

function markdownFragment(
  html: string,
  labels: MarkdownLabels,
  signal: AbortSignal,
  linkPath?: MarkdownLinkPath,
) {
  const fragment = purify.sanitize(html, {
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
  for (const input of fragment.querySelectorAll('input')) {
    if (
      input.type !== 'checkbox' ||
      !input.matches('li > input:first-child, li > p:first-child > input:first-child')
    ) {
      input.remove();
      continue;
    }
    for (const { name } of [...input.attributes]) {
      if (name !== 'type' && name !== 'checked' && name !== 'disabled') input.removeAttribute(name);
    }
    input.disabled = true;
  }
  for (const element of fragment.querySelectorAll('[class]')) {
    const language = element.matches('pre > code')
      ? [...element.classList].find((name) => /^language-[\w+-]{1,40}$/.test(name))
      : undefined;
    if (language) element.setAttribute('class', language);
    else element.removeAttribute('class');
  }
  for (const link of fragment.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const path = linkPath?.(link.getAttribute('href')!);
    if (path) {
      link.classList.add('markdown-link-with-icon');
      const icon = fileTypeIcon(path);
      icon.classList.add('markdown-file-icon');
      link.prepend(icon);
    }
  }
  for (const table of fragment.querySelectorAll('table')) {
    const wrapper = document.createElement('div');
    wrapper.className = 'markdown-table';
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', labels.table);
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
  for (const pre of fragment.querySelectorAll('pre')) {
    const code = pre.querySelector(':scope > code');
    if (!code) {
      pre.className = 'code-block';
      continue;
    }
    const box = document.createElement('div');
    box.className = 'code-block';
    const header = document.createElement('div');
    header.className = 'code-header';
    const language = [...code.classList].find((name) => name.startsWith('language-'));
    const label = document.createElement('span');
    label.textContent = language?.slice(9) || labels.code;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = labels.copy;
    let timer: number | undefined;
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    copy.addEventListener(
      'click',
      async () => {
        clearTimeout(timer);
        copy.textContent = labels.copy;
        copy.disabled = true;
        try {
          await navigator.clipboard.writeText(code.textContent ?? '');
          if (signal.aborted) return;
          copy.textContent = labels.copied;
          timer = window.setTimeout(() => {
            copy.textContent = labels.copy;
          }, actionFeedbackMs);
        } catch {
          if (!signal.aborted) copy.textContent = labels.copyUnavailable;
        } finally {
          if (!signal.aborted) copy.disabled = false;
        }
      },
      { signal },
    );
    header.append(label, copy);
    pre.replaceWith(box);
    box.append(header, pre);
  }
  return fragment;
}
