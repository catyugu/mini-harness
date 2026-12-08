import { Service, type Context } from 'mini-harness/cordis';
import { createElement, useMemo, type ComponentType } from 'react';
import { KeyedRegistry } from '@mini-harness/ui-runtime/keyed-registry';
import type {
  MessageFooterContribution,
  MessageFooterItem,
  RecordContribution,
  ToolLabel,
} from '../history-api.tsx';

function bindView<P extends { signal: AbortSignal }>(View: ComponentType<P>, registered: AbortSignal) {
  return function Contribution(props: P) {
    const signal = useMemo(() => AbortSignal.any([registered, props.signal]), [props.signal]);
    return createElement(View, { ...props, signal });
  };
}

export class MessageExtensions {
  private items: readonly MessageFooterContribution[] = [];
  private readonly records = new KeyedRegistry<string, RecordContribution>();
  private labels = new Map<string, ToolLabel>();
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
      const remove = this.records.add(
        key,
        { View: bindView(View, lifetime.signal), id: this.nextId++ },
        priority,
      );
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
      this.labels = new Map(this.labels).set(kind, label);
      this.changed();
      return () => {
        const labels = new Map(this.labels);
        labels.delete(kind);
        this.labels = labels;
        this.changed();
      };
    });
  }

  toolLabels = (): ReadonlyMap<string, ToolLabel> => this.labels;

  footerItems = () => this.items;

  registerFooterItem(item: MessageFooterItem) {
    return Service.caller(this).effect(() => {
      if (this.items.some(({ id }) => id === item.id)) throw new Error('Duplicate message item: ' + item.id);
      const lifetime = new AbortController();
      const contribution = { ...item, View: bindView(item.View, lifetime.signal), instance: this.nextId++ };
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
