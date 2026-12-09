import { Service, type Context } from 'mini-harness/cordis';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type { ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import type {
  MessageFooterContribution,
  MessageFooterItem,
  RecordContribution,
  ToolLabel,
} from '../history-api.tsx';

export class MessageExtensions {
  private items: readonly MessageFooterContribution[] = [];
  private readonly records = new KeyedRegistry<string, RecordContribution>();
  private readonly labels = new Map<string, ToolLabel>();
  private nextId = 0;
  constructor(private readonly ctx: Context) {}

  subscribe = (listener: () => void) => this.ctx.on('conversation/extensions-changed', listener);

  private changed() {
    void this.ctx.parallel('conversation/extensions-changed').catch((error) => this.ctx.logger.error(error));
  }

  registerRecord(plugin: string, kind: string, View: RecordContribution['View'], priority = 0) {
    return Service.caller(this).effect(() => {
      const key = JSON.stringify([plugin, kind]);
      const lifetime = new AbortController();
      const remove = this.records.add(key, { View, signal: lifetime.signal, id: this.nextId++ }, priority);
      this.changed();
      return () => {
        const selected = this.records.get(key);
        lifetime.abort();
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

  registerToolLabel(kind: string, label: ToolLabel) {
    return Service.caller(this).effect(() => {
      if (this.labels.has(kind)) throw new Error('Duplicate tool label: ' + kind);
      this.labels.set(kind, label);
      this.changed();
      return () => {
        this.labels.delete(kind);
        this.changed();
      };
    });
  }

  toolLabel(kind: string, tool: ToolDisplay) {
    return this.labels.get(kind)?.(tool);
  }

  footerItems = () => this.items;

  registerFooterItem(item: MessageFooterItem) {
    return Service.caller(this).effect(() => {
      if (this.items.some(({ id }) => id === item.id)) throw new Error('Duplicate message item: ' + item.id);
      const lifetime = new AbortController();
      const contribution = { ...item, instance: this.nextId++, signal: lifetime.signal };
      this.items = [...this.items, contribution].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      this.changed();
      return () => {
        lifetime.abort();
        this.items = this.items.filter((entry) => entry !== contribution);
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
