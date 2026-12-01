import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { ToolPlacement, ToolRenderer, ToolView, ToolViews } from './api.ts';

export class ToolViewRegistry implements ToolViews {
  private readonly renderers = {
    body: new KeyedRegistry<string, ToolRenderer>(),
    action: new KeyedRegistry<string, ToolRenderer>(),
    summary: new KeyedRegistry<string, ToolRenderer>(),
    status: new KeyedRegistry<string, ToolRenderer>(),
    input: new KeyedRegistry<string, ToolRenderer>(),
    diagnostics: new KeyedRegistry<string, ToolRenderer>(),
  };
  private readonly events = new EventTarget();

  register(name: string, render: ToolRenderer, placement: ToolPlacement = 'body', priority = 0) {
    const registry = this.renderers[placement];
    const remove = registry.add(name, render, priority);
    const change = () => this.events.dispatchEvent(new CustomEvent('change', { detail: name }));
    change();
    return () => {
      const selected = registry.get(name);
      remove();
      if (selected !== registry.get(name)) change();
    };
  }

  subscribe(listener: (name: string) => void, signal: AbortSignal) {
    this.events.addEventListener('change', (event) => listener((event as CustomEvent<string>).detail), {
      signal,
    });
  }

  render(tool: ToolView, signal: AbortSignal, placement: ToolPlacement = 'body') {
    const render = this.renderers[placement].get(tool.name);
    if (!render) return;
    const lifetime = new AbortController();
    try {
      const node = render(tool, AbortSignal.any([signal, lifetime.signal]));
      if (node) return node;
    } catch (error) {
      console.error('Tool renderer failed', error);
    }
    lifetime.abort();
  }
}
