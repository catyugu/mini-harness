import type { Context } from 'mini-harness/cordis';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { approvalTimeout, type ApprovalMode } from '@mini-harness/approval/shared';
import { options } from './mode-options.ts';

function registerSettings(ctx: Context) {
  const config = browserPluginSettings(ctx);
  ctx.miniSettingsRegistry.registerPlugin(config.id, function ApprovalConfiguration({ signal }) {
    return (
      <ConfigurationForm
        signal={signal}
        save={(data) =>
          config.patch({ defaultMode: data.get('defaultMode'), timeoutMs: Number(data.get('timeoutMs')) })
        }
      >
        <label className="ui-field">
          <span>Default approval mode</span>
          <select name="defaultMode" defaultValue={config.get<ApprovalMode>('defaultMode')}>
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
            defaultValue={config.get<number>('timeoutMs')}
          />
        </label>
      </ConfigurationForm>
    );
  });
}

export default { inject: ['miniSettingsRegistry'], apply: registerSettings };
