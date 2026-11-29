import type { Context } from 'mini-harness/cordis';
import type { PreviewResource } from './api.ts';

function linkedPath(source: string, target: string) {
  const base = target.startsWith('/') ? '' : source.slice(0, source.lastIndexOf('/') + 1);
  const parts: string[] = [];
  for (const part of (base + target).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  const path = parts.join('/') || '.';
  return /(?:\/|(?:^|\/)\.{1,2})$/.test(target) ? path + '/' : path;
}

export function bindNavigation(
  ctx: Context,
  content: HTMLElement,
  resource: PreviewResource,
  status: HTMLElement,
  signal: AbortSignal,
) {
  const navigate = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
    const href = event.target.closest('a[href]')?.getAttribute('href')?.trim();
    if (href === undefined || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return;

    event.preventDefault();
    let path: string;
    try {
      path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    } catch {
      status.textContent = 'Invalid link encoding.';
      return;
    }
    if (!path) {
      if (href.includes('#')) status.textContent = 'Document anchors are not supported.';
      return;
    }
    if (resource.kind !== 'workspace') {
      status.textContent = 'Relative links require a workspace file.';
      return;
    }
    ctx.miniFilePreview.open({ ...resource, path: linkedPath(resource.path, path) }, 'sidebar');
  };
  content.addEventListener('click', navigate, { signal });
  content.addEventListener('auxclick', navigate, { signal });
}
