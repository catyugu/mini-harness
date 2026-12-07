import type { Context } from 'mini-harness/cordis';
import { overflowActions } from './actions.ts';
import type { BrowserPrimitives } from './api.ts';
import {
  button,
  field,
  dialog,
  iconButton,
  positionFloating,
  bindPopover,
  recordRow,
  disclosurePane,
} from './primitives.ts';
import { hydrateIcons, icon } from './icons.ts';

/** Elements contributed by plugins are hydrated without a global app-entry pass. */
const setup = (ctx: Context) => {
  const primitives: BrowserPrimitives = {
    button,
    field,
    dialog,
    icon,
    iconButton,
    positionFloating,
    bindPopover,
    diffBlock(parts) {
      const block = document.createElement('pre');
      block.className = 'code-block ui-diff';
      for (const { text, tone } of parts) {
        const span = document.createElement('span');
        if (tone) span.dataset.tone = tone;
        span.textContent = text;
        block.append(span);
      }
      return block;
    },
    recordRow,
    disclosurePane,
    overflowActions,
    status(text, kind = 'status') {
      const node = document.createElement('p');
      node.className = 'hint';
      node.setAttribute('role', kind);
      node.textContent = text;
      return node;
    },
    menu(label, items) {
      const node = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = label;
      node.append(summary, ...items);
      return node;
    },
  };
  ctx.provide('miniPrimitives', primitives);
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) if (node instanceof HTMLElement) hydrateIcons(node);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  hydrateIcons();
  ctx.effect(() => () => observer.disconnect());
};

export default { inject: [], provide: ['miniPrimitives'], apply: setup };
