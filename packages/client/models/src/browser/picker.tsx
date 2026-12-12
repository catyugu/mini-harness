import type { Context } from 'mini-harness/cordis';
import type { FactoryComponentPropsOf } from '@mini-harness/ui-slots/browser/api';
import type { ModelsData } from './api.ts';
import { ModelPicker } from './model-picker-view.tsx';
import { en, zh } from './locale.ts';

export function registerModelPicker(ctx: Context, catalog: ModelsData) {
  ctx.locale.register('models', { en, zh });
  const View = ctx.miniSlots.bind(
    (_owner: FactoryComponentPropsOf<'models.picker'>) => ({ hooks: { catalog } }),
    ModelPicker,
    'models',
  );
  ctx.miniSlots.registerFactory('models.picker', View);
}
