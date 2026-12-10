import type { Context } from 'mini-harness/cordis';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { ModelPickerProps, ModelsData } from './api.ts';
import { ModelPicker } from './model-picker-view.tsx';
import { en, zh } from './locale.ts';

export function registerModelPicker(ctx: Context, catalog: ModelsData) {
  ctx.locale.register('models', { en, zh });
  ctx.miniSlots.declare('models.picker', 'single');
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps & ModelPickerProps) => ({ hooks: { catalog } }),
    ModelPicker,
    'models',
  );
  ctx.miniSlots.register('models.picker', View, { key: 'picker' });
}
