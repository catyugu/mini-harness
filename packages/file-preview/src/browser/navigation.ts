import { codeExtensions, extension } from '../shared/content.ts';

function relativeHref(href: string) {
  return !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href);
}

export function workspaceLinkIcon(href: string) {
  const target = href.trim();
  if (!relativeHref(target)) return;
  const path = target.split(/[?#]/, 1)[0];
  if (!path) return;
  if (path.endsWith('/') || /(?:^|\/)\.{1,2}$/.test(path)) return 'folder';
  return codeExtensions.has(extension(path)) ? 'file-code' : 'file-text';
}

export function bindMarkdownNavigation(
  content: HTMLElement,
  signal: AbortSignal,
  {
    open,
    report,
    selector = 'a[href]',
  }: {
    open(path: string): void;
    report(message: string): void;
    selector?: string;
  },
) {
  const navigate = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
    const href = event.target.closest(selector)?.getAttribute('href')?.trim();
    if (href === undefined || !relativeHref(href)) return;

    event.preventDefault();
    let path: string;
    try {
      path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    } catch {
      report('Invalid link encoding.');
      return;
    }
    if (!path) {
      if (href.includes('#')) report('Document anchors are not supported.');
      return;
    }
    open(/(?:^|\/)\.{1,2}$/.test(path) ? path + '/' : path);
  };
  content.addEventListener('click', navigate, { signal });
  content.addEventListener('auxclick', navigate, { signal });
}
