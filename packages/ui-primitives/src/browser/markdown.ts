import { icon } from './icons.ts';
import katex from './vendor/katex.ts';
import { Marked } from './vendor/marked.ts';
import purify from './vendor/purify.ts';

// Stop display math at paragraph and fence boundaries when its closer is still missing.
const blockMath =
  /^ {0,3}(?:\$\$(?!\$)((?:\\[^\n]|[^\\$\n]|\$(?!\$)|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\$\$|\\\[((?:\\(?!\])[^\n]|[^\\\n]|\n(?![ \t]*\n| {0,3}(?:`{3,}|~{3,})))+)\\\])[ \t]*(?:\n|$)/;
const inlineMath =
  /^(?:\$(?![\s$])((?:\\[^\n]|[^\\$`\n])+)(?<!\s)\$(?![\d$])|\\\(((?:\\(?!\))[^\n]|[^\\`\n])+)\\\))/;

export const markdownSource = new WeakMap<HTMLElement, string>();

type LinkIcon = (href: string) => Parameters<typeof icon>[0] | undefined;

export function renderMarkdown(target: HTMLElement, text: string, linkIcon?: LinkIcon) {
  target.classList.add('markdown');
  markdownSource.set(target, text);
  // Only placeholders emitted by this parse can select formulas for rendering.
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
          if (match) return { type: 'blockMath', raw: match[0], text: (match[1] ?? match[2]).trim() };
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
  const fragment = markdownFragment(parser.parser(parser.lexer(text)), linkIcon);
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

function markdownFragment(html: string, linkIcon?: LinkIcon) {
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
    const spec = linkIcon?.(link.getAttribute('href')!);
    if (spec) {
      link.classList.add('markdown-link-with-icon');
      link.prepend(icon(spec));
    }
  }
  for (const table of fragment.querySelectorAll('table')) {
    const wrapper = document.createElement('div');
    wrapper.className = 'markdown-table';
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', 'Markdown table');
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
    label.textContent = language?.slice(9) || 'Code';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code.textContent ?? '');
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Copy unavailable';
      }
    };
    header.append(label, copy);
    pre.replaceWith(box);
    box.append(header, pre);
  }
  return fragment;
}
