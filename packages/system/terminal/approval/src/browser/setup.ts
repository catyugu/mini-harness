import { onView } from '@mini-harness/ui-runtime/view-events';
import type { Context } from 'mini-harness/cordis';
import { bindFormSubmit, button, choicePicker, field, icon } from '@mini-harness/ui-components';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { mountApprovals } from './approval-panel.ts';
import { setupApprovalData } from './approval-data.ts';
import { approvalTimeout, type ApprovalMode } from '../shared/approval.ts';

const options: { value: ApprovalMode; label: string }[] = [
  { value: 'standard', label: 'Ask when needed' },
  { value: 'automatic', label: 'Auto-approve' },
];

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer',
      (signal) => {
        const picker = choicePicker<ApprovalMode>(
          'Approval',
          (value) => {
            if (value !== mode.get()) void mode.set(value).catch(report);
          },
          signal,
          (trigger) => {
            trigger.className = 'icon-button';
            trigger.replaceChildren(icon('shield'));
          },
        );
        const render = () => picker.update(options, mode.get());
        onView(ctx, signal, 'conversation/mode-changed', (endpoint) => {
          if (endpoint === 'approval-mode') render();
        });
        render();
        return picker.node;
      },
      { key: 'approval', order: -100 },
    ),
  );
}

export function registerApprovals(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  let remove: (() => void) | undefined;
  const render = () => {
    const pending = approvals.get().some(({ sessionId }) => sessionId === selection.activeConversation);
    if (pending && !remove) {
      remove = ctx.miniSlots.register('conversation.composer-view', (signal) => mountApprovals(ctx, signal), {
        key: 'composer',
        priority: 1,
      });
    } else if (!pending && remove) {
      remove();
      remove = undefined;
    }
  };
  ctx.on('selection/changed', render);
  approvals.subscribe(render, ctx.fiber.signal);
  ctx.effect(() => () => remove?.());
  render();
}

function registerSettings(ctx: Context) {
  const config = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), () => {
      const form = document.createElement('form');
      form.className = 'ui-stack';
      const mode = document.createElement('select');
      for (const { value, label } of options) mode.add(new Option(label, value));
      mode.value = config.get<ApprovalMode>('defaultMode');
      const input = document.createElement('input');
      input.type = 'number';
      input.required = true;
      input.min = String(approvalTimeout.minimum);
      input.max = String(approvalTimeout.maximum);
      input.valueAsNumber = config.get<number>('timeoutMs');
      const save = button('Save configuration', 'primary');
      save.type = 'submit';
      form.append(
        field('Default approval mode', mode),
        field('Approval timeout (ms)', input),
        save,
        bindFormSubmit(
          form,
          save,
          () => config.patch({ defaultMode: mode.value, timeoutMs: input.valueAsNumber }),
          'Saved.',
        ),
      );
      return form;
    }),
  );
}

export default {
  inject: ['miniSelection', 'miniProjections'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniRunProjection'], registerApprovals);
    ctx.inject(['miniSettingsRegistry'], registerSettings);
  },
};
