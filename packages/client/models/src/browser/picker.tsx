import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import type { ModelsData } from './api.ts';
import { ModelPicker } from './model-picker-view.tsx';
import { en, zh } from './locale.ts';

export function registerModelPicker(ctx: Context, catalog: ModelsData) {
  ctx.locale.register('models', { en, zh });
  const View = ctx.miniSlots.bind(
    (_owner: Observable<FactoryViewProps<'models.picker'>>) => ({
      hooks: { catalog },
      outlets: {
        options: ctx.miniSlots.outlet('conversation.input.model.options'),
        pane: ctx.miniSlots.outlet('conversation.input.model.pane'),
        label: ctx.miniSlots.outlet('conversation.input.model.label'),
      },
    }),
    ModelPicker,
    'models',
  );
  ctx.miniSlots.registerFactory('models.picker', View, {
    scope: 'session-maybe',
    slots: {},
    children: {
      'conversation.input.model.options': { kind: 'list', scope: 'session-maybe' },
      'conversation.input.model.pane': { kind: 'keyed', scope: 'session-maybe' },
      'conversation.input.model.label': { kind: 'single', scope: 'session-maybe' },
    },
  });
}
