import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { bindFormSubmit, button, field } from '@mini-harness/ui-primitives/primitives';
import { turnLimit } from '@mini-harness/agent/limits';

function registerConfiguration(ctx: Context) {
  // Keep the form mounted until its save feedback has been rendered.
  ctx.on('internal/update', () => {});
  const configuration = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), () => {
      const form = document.createElement('form');
      form.className = 'agent-config ui-stack';
      const input = document.createElement('input');
      input.type = 'number';
      input.required = true;
      input.min = String(turnLimit.minimum);
      input.max = String(turnLimit.maximum);
      input.valueAsNumber = configuration.get<number>('maxTurns');
      const save = button('Save configuration', 'primary');
      save.type = 'submit';
      const status = bindFormSubmit(
        form,
        save,
        () => configuration.set('maxTurns', input.valueAsNumber),
        'Saved.',
      );
      form.append(field('Maximum turns per run', input), save, status);
      return form;
    }),
  );
}

export default { inject: ['miniSettingsRegistry'], apply: registerConfiguration };
