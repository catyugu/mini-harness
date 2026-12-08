import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { turnLimit } from '../shared/limits.ts';

import type { AgentConfig } from '../manifests/agent.ts';

function registerConfiguration(ctx: Context) {
  const config = browserPluginSettings<AgentConfig>(ctx);
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), function AgentConfiguration({ signal }) {
    return (
      <ConfigurationForm
        className="agent-config"
        signal={signal}
        save={(data) => config.patch({ maxTurns: Number(data.get('maxTurns')) })}
      >
        <label className="ui-field">
          <span>Maximum turns per run</span>
          <input
            name="maxTurns"
            type="number"
            required
            min={turnLimit.minimum}
            max={turnLimit.maximum}
            defaultValue={config.get().maxTurns}
          />
        </label>
      </ConfigurationForm>
    );
  });
}

export default { inject: ['miniSettingsRegistry'], apply: registerConfiguration };
