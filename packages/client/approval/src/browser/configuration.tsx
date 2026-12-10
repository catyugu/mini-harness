import type { Context } from 'mini-harness/cordis';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { browserPluginSettings, type BrowserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { approvalTimeout, type ApprovalMode } from '@mini-harness/approval/shared';
import { options } from './mode-options.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    miniApprovalDefaults: {
      get(): ApprovalMode;
      subscribe(listener: () => void): () => void;
    };
  }
}

function registerSettings(ctx: Context, config: BrowserPluginSettings) {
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

export default {
  provide: ['miniApprovalDefaults'],
  apply(ctx: Context) {
    const config = browserPluginSettings(ctx);
    ctx.provide('miniApprovalDefaults', {
      get: () => config.get<ApprovalMode>('defaultMode'),
      subscribe: config.subscribe,
    });
    ctx.inject(['miniSettingsRegistry'], (settings) => registerSettings(settings, config));
  },
};
