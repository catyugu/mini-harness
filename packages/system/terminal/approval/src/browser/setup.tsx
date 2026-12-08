import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { ChoicePicker, ConfigurationForm, Icon } from '@mini-harness/ui-components';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { approvalView } from './approval-panel.tsx';
import { setupApprovalData } from './approval-data.ts';
import { approvalTimeout, type ApprovalConfig, type ApprovalMode } from '../shared/approval.ts';

const options: { value: ApprovalMode; label: string }[] = [
  { value: 'standard', label: 'Ask when needed' },
  { value: 'automatic', label: 'Auto-approve' },
];

function registerControl(ctx: Context) {
  const { mode } = ctx.miniApprovals;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const subscribe = (listener: () => void) =>
    ctx.on('conversation/mode-changed', (endpoint) => {
      if (endpoint === 'approval-mode') listener();
    });
  ctx.miniSlots.register(
    'conversation.composer',
    function ApprovalModePicker({ signal }) {
      const selected = useSyncExternalStore(subscribe, mode.get);
      return (
        <ChoicePicker
          label="Approval"
          value={selected}
          choices={options}
          signal={signal}
          triggerContent={<Icon name="shield" />}
          onSelect={(value) => {
            if (value !== mode.get()) void mode.set(value).catch(report);
          }}
        />
      );
    },
    { key: 'approval', order: -100 },
  );
}

export function registerApprovals(ctx: Context) {
  const { miniSelection: selection, miniApprovals: approvals } = ctx;
  const View = approvalView(ctx);
  let remove: (() => void) | undefined;
  const render = () => {
    const pending = approvals.get().some(({ sessionId }) => sessionId === selection.activeConversation);
    if (pending && !remove) {
      remove = ctx.miniSlots.register('conversation.composer-view', View, {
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
  const config = browserPluginSettings<ApprovalConfig>(ctx);
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), function ApprovalConfiguration({ signal }) {
    return (
      <ConfigurationForm
        signal={signal}
        save={async (data) => {
          const selected = options.find(({ value }) => value === data.get('defaultMode'));
          if (!selected) throw new Error('Invalid approval mode');
          await config.patch({ defaultMode: selected.value, timeoutMs: Number(data.get('timeoutMs')) });
        }}
      >
        <label className="ui-field">
          <span>Default approval mode</span>
          <select name="defaultMode" defaultValue={config.get().defaultMode}>
            {options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="ui-field">
          <span>Approval timeout (ms)</span>
          <input
            type="number"
            name="timeoutMs"
            required
            min={approvalTimeout.minimum}
            max={approvalTimeout.maximum}
            defaultValue={config.get().timeoutMs}
          />
        </label>
      </ConfigurationForm>
    );
  });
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
