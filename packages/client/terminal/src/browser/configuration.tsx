import './configuration.css';
import { useEffect, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { ConfigurationForm } from '@mini-harness/ui-components';
import {
  defaultShell,
  type ShellDialect,
  type ShellInfo,
  type ShellSetting,
} from '@mini-harness/terminal/dialects';
import { shellLimits } from '@mini-harness/terminal/limits';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.miniSettingsRegistry.registerPlugin(configuration.id, function TerminalConfiguration({ signal }) {
    const [data, setData] = useState<{ shells?: ShellInfo[]; error?: string }>({});
    useEffect(() => {
      const lifetime = new AbortController();
      const own = AbortSignal.any([signal, lifetime.signal]);
      void browserRequest<ShellInfo[]>(ctx, '/shell/dialects', { signal: own })
        .then((shells) => {
          if (!own.aborted) setData({ shells });
        })
        .catch((error) => {
          if (!own.aborted) setData({ error: String(error) });
        });
      return () => lifetime.abort();
    }, [signal]);
    const { shells, error } = data;
    if (!shells)
      return (
        <p className="hint" role="status">
          {error ?? 'Loading interpreters…'}
        </p>
      );
    const configured = configuration.get<Partial<Record<ShellDialect, string>>>('executables');
    const limits = Object.entries(shellLimits);
    return (
      <ConfigurationForm
        className="shell-config"
        signal={signal}
        save={(data) =>
          configuration.patch({
            shell: data.get('shell'),
            executables: Object.fromEntries(
              shells.map(({ id }) => [id, String(data.get(id)).trim()]).filter(([, path]) => path),
            ),
            ...Object.fromEntries(limits.map(([key]) => [key, Number(data.get(key))])),
          })
        }
      >
        <p className="hint">
          Commands run with your user permissions. Dangerous commands follow the Approval policy when enabled.
          This is not a sandbox.
        </p>
        <label className="ui-field">
          <span>Default interpreter</span>
          <select name="shell" defaultValue={configuration.get<ShellSetting>('shell')}>
            <option value={defaultShell}>Platform default</option>
            {shells.map(({ id, title, executable }) => (
              <option key={id} value={id}>
                {title}
                {!executable && ' (unavailable)'}
              </option>
            ))}
          </select>
        </label>
        <div className="ui-stack">
          {shells.map(({ id, title, executable }) => (
            <label key={id} className="ui-field">
              <span>
                <strong>{title}</strong>
                <small>
                  {executable ? 'Detected executable, or type a path to use instead' : 'Not found'}
                </small>
              </span>
              <input
                type="text"
                name={id}
                defaultValue={configured?.[id] ?? ''}
                placeholder={executable ?? 'Not found'}
              />
            </label>
          ))}
        </div>
        {limits.map(([key, { title, description, minimum, maximum }]) => (
          <label key={key} className="ui-field">
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
            <input
              type="number"
              name={key}
              required
              min={minimum}
              max={maximum}
              defaultValue={configuration.get<number>(key)}
            />
          </label>
        ))}
      </ConfigurationForm>
    );
  });
}

export default {
  inject: ['miniSettingsRegistry'],
  apply: registerConfiguration,
};
