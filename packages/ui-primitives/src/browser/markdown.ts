import { marked } from './vendor/marked.ts';
import purify from './vendor/purify.ts';

export const markdownSource = new WeakMap<HTMLElement, string>();

export function renderMarkdown(target: HTMLElement, text: string, interactive = true) {
  target.classList.add('markdown');
  markdownSource.set(target, text);
  const fragment = purify.sanitize(marked.parse(text, { async: false, gfm: true }), {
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
  for (const link of fragment.querySelectorAll('a')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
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
    if (!interactive || !code) {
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
  target.replaceChildren(fragment);
}
