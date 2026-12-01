import type { Context } from 'mini-harness/cordis';
import { ToolViewRegistry } from './registry.ts';
import { toolCard } from './card.ts';
import { readToolRecord, toolRecordKind, toolRecordOwner } from '../shared/record.ts';

export default {
  provide: ['miniToolViews'],
  apply(ctx: Context) {
    const views = new ToolViewRegistry();
    ctx.provide('miniToolViews', views);
    ctx.inject(['miniMessages'], (history) => {
      history.effect(() =>
        history.miniMessages.registerRecord(
          toolRecordOwner.pluginId,
          toolRecordKind,
          (record, { signal, subscribe }) => {
            let data = readToolRecord(record)!;
            let lifetime = new AbortController();
            const card = toolCard(ctx, data, AbortSignal.any([signal, lifetime.signal]));
            const render = () => {
              lifetime.abort();
              lifetime = new AbortController();
              const next = toolCard(ctx, data, AbortSignal.any([signal, lifetime.signal]));
              card.dataset.state = data.state;
              card.replaceChildren(...next.children);
            };
            views.subscribe((name) => {
              if (name === data.name) render();
            }, signal);
            subscribe((next) => {
              data = readToolRecord(next)!;
              render();
            });
            return card;
          },
        ),
      );
    });
  },
};
