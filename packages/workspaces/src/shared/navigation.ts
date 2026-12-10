import { codeExtensions, extension } from './file-type.ts';

// An empty path is a local link without a usable destination. Undefined leaves navigation to the browser.
function localLinkPath(
  href: string,
  report?: (message: string) => void,
  labels?: { invalidLink: string; anchorsUnsupported: string },
) {
  const target = href.trim();
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return;
  let path: string;
  try {
    path = decodeURIComponent(target.replace(/[?#][\s\S]*$/, ''));
  } catch {
    report?.(labels?.invalidLink ?? 'Invalid link encoding.');
    return '';
  }
  if (!path && target.includes('#'))
    report?.(labels?.anchorsUnsupported ?? 'Document anchors are not supported.');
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
    labels,
  }: {
    open(path: string): void;
    report(message: string): void;
    selector?: string;
    labels?: { invalidLink: string; anchorsUnsupported: string };
  },
) {
  const navigate = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
    const href = event.target.closest(selector)?.getAttribute('href');
    if (href == null) return;
    const path = localLinkPath(href, report, labels);
    if (path === undefined) return;
    event.preventDefault();
    if (path) open(path);
  };
  content.addEventListener('click', navigate, { signal });
  content.addEventListener('auxclick', navigate, { signal });
}
