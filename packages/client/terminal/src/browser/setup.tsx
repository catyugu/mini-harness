import './style.css';
import { useEffect, useState } from 'react';
import {
  toolCard,
  toolRecordOwner,
  type ToolView,
} from '@mini-harness/client-conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import {
  defaultShell,
  type ShellDialect,
  type ShellInfo,
  type ShellSetting,
} from '@mini-harness/terminal/dialects';
import { shellLimits } from '@mini-harness/terminal/limits';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings(ctx, 'mini-harness/plugins/terminal');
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

function outputBlock(text: string) {
  return <pre className="code-block">{text}</pre>;
}

function renderOutput(tool: ToolView, format: (result: Record<string, unknown>) => string) {
  const text = tool.content?.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
  if (!text) return;
  try {
    return outputBlock(format(JSON.parse(text)));
  } catch {
    return outputBlock(text);
  }
}

function renderTerminalOutput(tool: ToolView) {
  return renderOutput(tool, ({ status, truncated, output }) => {
    let heading = 'Terminal output';
    if (status === 'exited') heading = 'Terminal exited';
    else if (status === 'timeout') heading = 'No output before the wait ended';
    return [heading, truncated ? '[Earlier output truncated]' : '', output].filter(Boolean).join('\n');
  });
}

function renderResult(tool: ToolView) {
  if (tool.streams) return outputBlock((tool.streams.stdout ?? '') + (tool.streams.stderr ?? ''));
  return renderOutput(
    tool,
    ({ code, stdout, stderr, stdoutOverflow, stderrOverflow }) =>
      'Exit ' +
      code +
      '\n' +
      (stdout ?? '') +
      (stdoutOverflow ? '\n[Remaining stdout: ' + stdoutOverflow + ']' : '') +
      (stderr ? '\n' + stderr : '') +
      (stderrOverflow ? '\n[Remaining stderr: ' + stderrOverflow + ']' : ''),
  );
}

function renderExitCode({ details }: ToolView) {
  const code = details?.exitCode;
  if (typeof code !== 'number') return;
  return (
    <span className="tool-exit-code" data-failed={code !== 0 ? 'true' : undefined}>
      Exit {code}
    </span>
  );
}

function registerToolViews(ctx: Context) {
  ctx.miniMessages.registerRecord(
    toolRecordOwner,
    'shell',
    toolCard({
      output: renderResult,
      summary: renderExitCode,
    }),
  );
  for (const name of ['terminal_send', 'terminal_read']) {
    ctx.miniMessages.registerRecord(toolRecordOwner, name, toolCard({ output: renderTerminalOutput }));
  }
  ctx.miniMessages.registerToolLabel('input:shell', ({ arguments: args }) => {
    if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string')
      return args.command;
  });
  ctx.miniMessages.registerToolLabel('summary:shell', ({ details }) => {
    if (typeof details?.exitCode === 'number') return 'Exit ' + details.exitCode;
  });
  ctx.miniMessages.registerToolLabel('diagnostics:shell', ({ details }) => {
    const paths = [details?.stdoutOverflow, details?.stderrOverflow].filter(
      (path) => typeof path === 'string',
    );
    if (paths.length) return paths.join(' · ');
  });
}

export default {
  apply(ctx: Context) {
    ctx.inject(['miniSettingsRegistry'], registerConfiguration);
    ctx.inject(['miniMessages'], registerToolViews);
  },
};
