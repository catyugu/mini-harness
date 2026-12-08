import { Service, type Context } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { LiveRecord } from '@mini-harness/conversation-execution/stream';
import type { MessageControl, RecordRenderer } from '../history-api.ts';

export class MessageExtensions {
  private readonly controls = new Map<string, MessageControl>();
  private readonly records = new KeyedRegistry<string, RecordRenderer>();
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

  controlsForMessage() {
    return [...this.controls.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  registerControl(control: MessageControl) {
    return Service.caller(this).effect(() => {
      if (this.controls.has(control.id)) throw new Error('Duplicate message control: ' + control.id);
      this.controls.set(control.id, control);
      this.changed();
      return () => {
        this.controls.delete(control.id);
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
