import type { Context } from 'mini-harness/cordis';
import type { PreviewResource } from './api.ts';

function linkedPath(source: string, target: string) {
  const base = target.startsWith('/') ? '' : source.slice(0, source.lastIndexOf('/') + 1);
  const prefix = base.match(/^(?:[a-z]:)?\/+/i)?.[0] ?? '';
  const parts: string[] = [];
  for (const part of (base.slice(prefix.length) + target).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  const path = prefix + (parts.join('/') || '.');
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
    const hash = href.indexOf('#');
    let path: string;
    let fragment: string;
    try {
      path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
      fragment = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
    } catch {
      status.textContent = 'Invalid link encoding.';
      return;
    }
    if (!path) {
      if (fragment) {
        const target = content.querySelector('#' + CSS.escape(fragment));
        if (target) target.scrollIntoView({ block: 'start' });
        else status.textContent = 'Link target is not available in this preview.';
      }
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
