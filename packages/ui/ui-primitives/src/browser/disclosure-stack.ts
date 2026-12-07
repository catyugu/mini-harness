import { icon } from './icons.ts';

export function disclosurePanel(title: string, body: HTMLElement) {
  const panel = document.createElement('details');
  panel.className = 'ui-disclosure ui-card ui-disclosure-panel';
  const summary = document.createElement('summary');
  summary.append(icon('chevron'), title);
  body.classList.add('ui-disclosure-panel-body');
  panel.append(summary, body);
  return panel;
}

const openEvent = 'disclosure:open';

export function revealDisclosure(panel: HTMLDetailsElement) {
  panel.dispatchEvent(new Event(openEvent, { bubbles: true }));
  panel.querySelector('summary')?.focus();
}

export class DisclosureStack {
  readonly node = document.createElement('div');
  private panels: HTMLDetailsElement[] = [];
  private expanded: HTMLDetailsElement | undefined;

  constructor() {
    this.node.className = 'ui-disclosure-stack';
    this.node.hidden = true;
    this.node.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const summary = event.target.closest('summary');
      const panel = summary?.parentElement;
      if (!(panel instanceof HTMLDetailsElement) || !this.panels.includes(panel)) return;
      event.preventDefault();
      this.expand(this.expanded === panel ? undefined : panel);
    });
    this.node.addEventListener(openEvent, ({ target }) => {
      if (target instanceof HTMLDetailsElement && this.panels.includes(target)) this.expand(target);
    });
  }

  private expand(next: HTMLDetailsElement | undefined) {
    if (next === this.expanded) return;
    if (this.expanded) this.expanded.open = false;
    this.expanded = next;
    if (next) next.open = true;
  }

  private pending: readonly HTMLElement[] | undefined;

  place = (nodes: readonly HTMLElement[]) => {
    if (!this.pending)
      queueMicrotask(() => {
        const latest = this.pending!;
        this.pending = undefined;
        this.render(latest);
      });
    this.pending = nodes;
  };

  private render(nodes: readonly HTMLElement[]) {
    const panels = nodes.map((node) => {
      if (!(node instanceof HTMLDetailsElement)) throw new Error('Expected a disclosure panel');
      return node;
    });
    const next = new Set(panels);
    const removedExpanded = this.expanded && !next.has(this.expanded);
    const replaced = this.panels.every((panel) => !next.has(panel));
    for (const panel of this.panels) if (!next.has(panel)) panel.remove();
    panels.forEach((panel, index) => {
      const current = this.node.children[index];
      if (current !== panel) this.node.insertBefore(panel, current ?? null);
    });
    if (replaced || removedExpanded) this.expand(panels[0]);
    this.panels = panels;
    this.node.hidden = !panels.length;
  }
}
