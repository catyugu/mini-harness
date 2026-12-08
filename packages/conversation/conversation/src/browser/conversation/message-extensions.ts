import { Service, type Context } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { LiveRecord } from '@mini-harness/conversation-execution/stream';
import type { MessageAction, RecordRenderer, TurnFooterRenderer } from '../history-api.ts';

export class MessageExtensions {
  private readonly actions = new Map<string, MessageAction>();
  private readonly records = new KeyedRegistry<string, RecordRenderer>();
  private readonly footers = new Map<string, TurnFooterRenderer>();
  constructor(private readonly ctx: Context) {}

  private changed() {
    void this.ctx.parallel('conversation/extensions-changed').catch((error) => this.ctx.logger.error(error));
  }

  registerRecord(plugin: string, kind: string, render: RecordRenderer, priority = 0) {
    return Service.caller(this).effect(() => {
      const key = JSON.stringify([plugin, kind]);
      const remove = this.records.add(key, render, priority);
      this.changed();
      return () => {
        const selected = this.records.get(key);
        remove();
        if (selected !== this.records.get(key)) this.changed();
      };
    });
  }

  recordRenderer(plugin: string, kind: string) {
    return (
      this.records.get(JSON.stringify([plugin, kind])) ?? this.records.get(JSON.stringify([plugin, '*']))
    );
  }

  renderRecord(
    render: RecordRenderer | undefined,
    record: LiveRecord,
    context: { sessionId: string; signal: AbortSignal },
  ) {
    if (!render) return;
    const lifetime = new AbortController();
    const signal = AbortSignal.any([context.signal, lifetime.signal]);
    const listeners: ((record: LiveRecord) => void)[] = [];
    let node: HTMLElement | undefined;
    try {
      node = render(structuredClone(record), {
        sessionId: context.sessionId,
        signal,
        subscribe: (listener) => listeners.push(listener),
      });
    } catch (error) {
      console.error('Conversation record renderer failed', error);
    }
    if (!node) {
      lifetime.abort();
      return;
    }
    let current = record;
    return {
      node,
      update: (next: LiveRecord) => {
        if (signal.aborted || current === next) return;
        current = next;
        for (const listener of listeners) {
          try {
            listener(structuredClone(next));
          } catch (error) {
            console.error('Conversation record renderer failed', error);
          }
        }
      },
    };
  }

  registerTurnFooter(id: string, render: TurnFooterRenderer) {
    return Service.caller(this).effect(() => {
      if (this.footers.has(id)) throw new Error('Duplicate turn footer: ' + id);
      this.footers.set(id, render);
      this.changed();
      return () => {
        this.footers.delete(id);
        this.changed();
      };
    });
  }

  turnFooters() {
    return this.footers.values();
  }

  actionsForMessage() {
    return [...this.actions.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  registerAction(action: MessageAction) {
    return Service.caller(this).effect(() => {
      if (this.actions.has(action.id)) throw new Error('Duplicate message action: ' + action.id);
      this.actions.set(action.id, action);
      this.changed();
      return () => {
        this.actions.delete(action.id);
        this.changed();
      };
    });
  }
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/extensions-changed'(): void;
  }
}
