import type { Context } from 'mini-harness/cordis';
import { hydrateIcons } from './icons.ts';

export function apply(ctx: Context) {
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) if (node instanceof HTMLElement) hydrateIcons(node);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  hydrateIcons();
  ctx.effect(() => () => observer.disconnect());
}
