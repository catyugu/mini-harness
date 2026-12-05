import { mountHistory } from './history.ts';
import type { Context } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { LiveRecord } from '@mini-harness/conversation-execution/stream';
import type { MessageAction, RecordRenderer, TurnFooterRenderer } from '../history-api.ts';

export class MessageExtensions {
  private readonly actions = new Map<string, MessageAction>();
  private readonly records = new KeyedRegistry<string, RecordRenderer>();
  private readonly footers = new Map<string, TurnFooterRenderer>();
  private readonly events = new EventTarget();

  readonly report = (error: unknown) => console.error('Conversation extension failed', error);

  registerRecord(plugin: string, kind: string, render: RecordRenderer, priority = 0) {
    const key = JSON.stringify([plugin, kind]);
    const remove = this.records.add(key, render, priority);
    const change = () => this.events.dispatchEvent(new Event('records'));
    change();
    return () => {
      const selected = this.records.get(key);
      remove();
      if (selected !== this.records.get(key)) change();
    };
  }

  subscribeToRecords(listener: () => void, signal: AbortSignal) {
    this.events.addEventListener('records', listener, { signal });
  }

  recordRenderer(plugin: string, kind: string) {
    return (
      this.records.get(JSON.stringify([plugin, kind])) ?? this.records.get(JSON.stringify([plugin, '*']))
    );
  }

  private renderWithLifetime(parent: AbortSignal, render: (signal: AbortSignal) => HTMLElement | undefined) {
    const lifetime = new AbortController();
    try {
      const node = render(AbortSignal.any([parent, lifetime.signal]));
      if (node) return node;
    } catch (error) {
      this.report(error);
    }
    lifetime.abort();
  }

  renderRecord(
    render: RecordRenderer | undefined,
    record: LiveRecord,
    context: { sessionId: string; signal: AbortSignal },
  ) {
    if (!render) return;
    const listeners = new Set<(record: LiveRecord) => void>();
    const node = this.renderWithLifetime(context.signal, (signal) => {
      signal.addEventListener('abort', () => listeners.clear(), { once: true });
      return render(structuredClone(record), {
        ...context,
        signal,
        subscribe(listener) {
          listeners.add(listener);
        },
      });
    });
    if (!node) return;
    let current = record;
    return {
      node,
      update: (next: LiveRecord) => {
        if (current === next) return;
        current = next;
        for (const listener of listeners) {
          try {
            listener(structuredClone(next));
          } catch (error) {
            this.report(error);
          }
        }
      },
    };
  }

  registerTurnFooter(id: string, render: TurnFooterRenderer) {
    if (this.footers.has(id)) throw new Error('Duplicate turn footer: ' + id);
    this.footers.set(id, render);
    this.events.dispatchEvent(new Event('footers'));
    return () => {
      this.footers.delete(id);
      this.events.dispatchEvent(new Event('footers'));
    };
  }

  turnFooters() {
    return this.footers.values();
  }

  subscribeToFooters(listener: () => void, signal: AbortSignal) {
    this.events.addEventListener('footers', listener, { signal });
  }

  actionsForMessage() {
    return [...this.actions.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  subscribe(listener: () => void, signal: AbortSignal) {
    this.events.addEventListener('change', listener, { signal });
  }

  registerAction(action: MessageAction) {
    if (this.actions.has(action.id)) throw new Error('Duplicate message action: ' + action.id);
    this.actions.set(action.id, action);
    this.events.dispatchEvent(new Event('change'));
    return () => {
      this.actions.delete(action.id);
      this.events.dispatchEvent(new Event('change'));
    };
  }
}

export default {
  provide: ['miniMessages'],
  apply(ctx: Context) {
    const messages = new MessageExtensions();
    ctx.provide('miniMessages', messages);
    ctx.inject(['harnessBrowser', 'miniRunProjection', 'miniComposer', 'miniSlots'], (browser) => {
      browser.effect(() =>
        browser.miniSlots.register(
          'conversation.history',
          (signal) => mountHistory(browser, messages, signal),
          { key: 'history' },
        ),
      );
    });
  },
};
