import type { Context } from 'mini-harness/cordis';
import { bindFormSubmit, choicePicker, button, field, iconButton } from '@mini-harness/ui-components';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { mountApprovals } from './approval-panel.ts';
import { setupApprovalData } from './approval-data.ts';
import { approvalTimeout, type ApprovalMode } from '../shared/approval.ts';

function registerControl(ctx: Context) {
  const mode = ctx.miniApprovals.mode;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer',
      (signal) => {
        const trigger = iconButton('Approval', 'shield', 'approval-toggle');
        const picker = choicePicker<ApprovalMode>(
          'Approval',
          (value) => {
            if (value !== mode.get()) void mode.set(value).catch(report);
          },
          signal,
          { trigger, width: 290, align: 'start' },
        );
        function render() {
          const current = mode.get();
          picker.update(
            [
              {
                value: 'standard',
                label: 'Ask when needed',
                description: 'Confirm operations that require approval',
              },
              {
                value: 'automatic',
                label: 'Auto-approve',
                description: 'Approve requests without confirmation',
              },
            ],
            current,
          );
          trigger.dataset.automatic = String(current === 'automatic');
        }
        mode.subscribe(render, signal);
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
  selection.subscribe(render, ctx.fiber.signal);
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
      const input = document.createElement('input');
      input.type = 'number';
      input.required = true;
      input.min = String(approvalTimeout.minimum);
      input.max = String(approvalTimeout.maximum);
      input.valueAsNumber = config.get<number>('timeoutMs');
      const save = button('Save configuration', 'primary');
      save.type = 'submit';
      form.append(
        field('Approval timeout (ms)', input),
        save,
        bindFormSubmit(form, save, () => config.patch({ timeoutMs: input.valueAsNumber }), 'Saved.'),
      );
      return form;
    }),
  );
}

export default {
  inject: ['miniSelection', 'miniProjections'],
  provide: ['miniApprovals'],
  async apply(ctx: Context) {
    ctx.on('internal/update', () => {});
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniRunProjection'], registerApprovals);
    ctx.inject(['miniSettingsRegistry'], registerSettings);
  },
};
