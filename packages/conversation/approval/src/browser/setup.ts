import type { Context } from 'mini-harness/cordis';
import {
  bindFormSubmit,
  bindPopover,
  button,
  field,
  iconButton,
  setIconButtonContent,
} from '@mini-harness/ui-components';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { mountApprovals } from './approval-panel.ts';
import { setupApprovalData } from './approval-data.ts';
import { approvalTimeout, type ApprovalMode } from '../shared/approval.ts';

function registerControl(ctx: Context) {
  const { miniApprovals: approvals, miniSelection: selection } = ctx;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  ctx.effect(() =>
    ctx.miniSlots.register(
      'conversation.composer',
      (signal) => {
        const node = document.createElement('div');
        const toggle = iconButton('Approval mode', 'shield', 'approval-toggle');
        toggle.setAttribute('aria-haspopup', 'true');
        toggle.setAttribute('aria-expanded', 'false');
        const menu = document.createElement('div');
        menu.className = 'ui-popover approval-menu ui-stack';
        menu.popover = 'auto';
        const options: { mode: ApprovalMode; label: string; description: string }[] = [
          {
            mode: 'standard',
            label: 'Ask when needed',
            description: 'Confirm operations that require approval',
          },
          {
            mode: 'automatic',
            label: 'Auto-approve',
            description: 'Automatically approve requests; tool access still applies',
          },
        ];
        const choices = options.map(({ mode, label, description }) => {
          const choice = button(label, 'quiet');
          choice.title = description;
          choice.onclick = () => {
            menu.hidePopover();
            void approvals.mode.set(mode).catch(report);
          };
          return { mode, choice };
        });
        const revoke = button('Revoke session approvals', 'quiet');
        revoke.onclick = () => {
          const id = selection.activeConversation;
          menu.hidePopover();
          if (id) void approvals.revoke(id).catch(report);
        };
        menu.append(...choices.map(({ choice }) => choice), document.createElement('hr'), revoke);
        node.append(toggle, menu);
        const open = bindPopover(toggle, menu, signal, { width: 240, prefer: 'above' });
        toggle.onclick = () => (menu.matches(':popover-open') ? menu.hidePopover() : open());
        function render() {
          const mode = approvals.mode.get();
          const label =
            mode === undefined ? 'Unavailable' : options.find((option) => option.mode === mode)!.label;
          setIconButtonContent(toggle, 'Approval: ' + label, 'shield');
          toggle.dataset.automatic = String(mode === 'automatic');
          toggle.disabled = mode === undefined;
          for (const item of choices) item.choice.setAttribute('aria-pressed', String(item.mode === mode));
          revoke.disabled = !selection.activeConversation;
        }
        approvals.mode.subscribe(render, signal);
        selection.subscribe(render, signal);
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
