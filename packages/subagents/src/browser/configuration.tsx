import { useState } from 'react';
import { ModelPicker } from '@mini-harness/models/browser/model-picker';
import type { Context } from 'mini-harness/cordis';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { childLimits } from '../shared/limits.ts';

export function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings<{
    maxDepth: number;
    maxParallel: number;
    model: ModelChoice | null;
  }>(ctx);
  const models = ctx.miniModels;
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), function SubagentConfiguration({ signal }) {
    const [choice, select] = useState(configuration.get().model);
    return (
      <ConfigurationForm
        className="subagent-config"
        signal={signal}
        save={(data) =>
          configuration.patch({
            maxDepth: Number(data.get('maxDepth')),
            maxParallel: Number(data.get('maxParallel')),
            model: choice,
          })
        }
      >
        <section className="ui-section">
          <h3>Run limits</h3>
          {(['maxDepth', 'maxParallel'] as const).map((id) => {
            const { title, minimum, maximum } = childLimits[id];
            return (
              <label key={id} className="ui-field">
                <span>{title}</span>
                <input
                  type="number"
                  name={id}
                  min={minimum}
                  max={maximum}
                  required
                  defaultValue={configuration.get()[id]}
                />
              </label>
            );
          })}
        </section>
        <section className="ui-section">
          <h3>Model selection</h3>
          <div className="ui-field">
            <span>Child model</span>
            <ModelPicker
              catalog={models}
              choice={choice}
              select={select}
              clear={() => select(null)}
              label="Child model"
              emptyLabel="Inherit parent model"
              signal={signal}
            />
          </div>
        </section>
      </ConfigurationForm>
    );
  });
}
