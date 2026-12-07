import type { Context } from 'mini-harness/cordis';
import { registerModelControls } from './composer.ts';
import { registerModelSettings } from './administration.ts';

export default {
  inject: ['miniModels'],
  apply(ctx: Context) {
    ctx.inject(['miniComposer', 'miniRunProjection', 'miniSlots'], registerModelControls);
    ctx.inject(['miniSettings', 'miniSettingsRegistry'], registerModelSettings);
  },
};
