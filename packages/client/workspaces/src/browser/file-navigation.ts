import { codeExtensions, extension } from '@mini-harness/workspaces/file-type';

// An empty path is a local link without a usable destination. Undefined leaves navigation to the browser.
function localLinkPath(href: string, report?: (message: string) => void) {
  const target = href.trim();
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return;
  let path: string;
  try {
    path = decodeURIComponent(target.replace(/[?#][\s\S]*$/, ''));
  } catch {
    report?.('Invalid link encoding.');
    return '';
  }
  if (!path && target.includes('#')) report?.('Document anchors are not supported.');
  return /(?:^|\/)\.{1,2}$/.test(path) ? path + '/' : path;
}

export function workspaceLinkIcon(href: string) {
  const path = localLinkPath(href);
  if (!path) return;
  if (path.endsWith('/')) return 'folder';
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
    const href = event.target.closest(selector)?.getAttribute('href');
    if (href == null) return;
    const path = localLinkPath(href, report);
    if (path === undefined) return;
    event.preventDefault();
    if (path) open(path);
  };
  content.addEventListener('click', navigate, { signal });
  content.addEventListener('auxclick', navigate, { signal });
}
