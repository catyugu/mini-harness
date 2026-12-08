import type { Context } from 'mini-harness/cordis';
import { bindFormSubmit, bindPopover, button, field, iconButton } from '@mini-harness/ui-components';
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
  const config = browserPluginSettings(ctx);
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer',
      (signal) => {
        const node = document.createElement('div');
        const trigger = iconButton('Approval', 'shield');
        const panel = document.createElement('div');
        panel.className = 'ui-popover ui-choice-list';
        panel.popover = 'auto';
        panel.id = 'approval-modes';
        panel.setAttribute('role', 'listbox');
        panel.setAttribute('aria-label', 'Approval');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', panel.id);
        const choices = options.map(({ value, label }) => {
          const choice = button(label, 'quiet');
          choice.className = 'ui-option';
          choice.tabIndex = -1;
          choice.setAttribute('role', 'option');
          choice.onclick = () => {
            panel.hidePopover();
            trigger.focus();
            if (value !== mode.get()) void mode.set(value).catch(report);
          };
          return choice;
        });
        panel.onkeydown = (event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          const index = choices.findIndex((choice) => choice === document.activeElement);
          const offset = event.key === 'ArrowDown' ? 1 : choices.length - 1;
          choices[(index + offset) % choices.length]?.focus();
        };
        panel.append(...choices);
        node.append(trigger, panel);
        const open = bindPopover(trigger, panel, signal, { width: 180, prefer: 'above' });
        const show = () => {
          open();
          panel.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
        };
        trigger.onclick = () => {
          if (panel.matches(':popover-open')) panel.hidePopover();
          else show();
        };
        trigger.onkeydown = (event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          if (!panel.matches(':popover-open')) show();
        };
        function render() {
          const current = mode.get();
          trigger.disabled = current === undefined;
          trigger.title =
            'Approval: ' + (options.find(({ value }) => value === current)?.label ?? 'Unavailable');
          trigger.setAttribute('aria-label', trigger.title);
          choices.forEach((choice, index) => {
            choice.setAttribute('aria-selected', String(options[index].value === current));
          });
          if (trigger.disabled && panel.matches(':popover-open')) panel.hidePopover();
        }
        mode.subscribe(render, signal);
        signal.addEventListener('abort', config.subscribe('defaultMode', render), { once: true });
        render();
        return node;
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
    ctx.on('internal/update', () => {});
    await setupApprovalData(ctx);
    ctx.inject(['miniSlots'], registerControl);
    ctx.inject(['miniSlots', 'miniRunProjection'], registerApprovals);
    ctx.inject(['miniSettingsRegistry'], registerSettings);
  },
};
