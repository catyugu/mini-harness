import { useEffect, useState } from 'react';
import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { ConfigurationForm } from '@mini-harness/ui-components';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { defaultShell, shellIds, type ShellInfo, type TerminalConfig } from '../shared/dialects.ts';
import { shellLimits } from '../shared/limits.ts';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings<TerminalConfig>(ctx);
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), function TerminalConfiguration({ signal }) {
    const [data, setData] = useState<
      { state: 'loading' } | { state: 'ready'; shells: ShellInfo[] } | { state: 'failed'; error: string }
    >({ state: 'loading' });
    useEffect(() => {
      const lifetime = new AbortController();
      const own = AbortSignal.any([signal, lifetime.signal]);
      void browserRequest<ShellInfo[]>(ctx, '/shell/dialects', { signal: own })
        .then((shells) => {
          if (!own.aborted) setData({ state: 'ready', shells });
        })
        .catch((error) => {
          if (!own.aborted) setData({ state: 'failed', error: String(error) });
        });
      return () => lifetime.abort();
    }, [signal]);
    if (data.state !== 'ready')
      return (
        <p className="hint" role="status">
          {data.state === 'failed' ? data.error : 'Loading interpreters…'}
        </p>
      );
    const { shells } = data;
    const configured = configuration.get().executables;
    const limits = ['timeoutMs', 'maxOutputBytes'] as const;
    return (
      <ConfigurationForm
        className="shell-config"
        signal={signal}
        save={async (data) => {
          const shell = ([defaultShell, ...shellIds] as const).find((id) => id === data.get('shell'));
          if (!shell) throw new Error('Invalid interpreter');
          await configuration.patch({
            shell,
            executables: Object.fromEntries(
              shells.map(({ id }) => [id, String(data.get(id)).trim()]).filter(([, path]) => path),
            ),
            timeoutMs: Number(data.get('timeoutMs')),
            maxOutputBytes: Number(data.get('maxOutputBytes')),
          });
        }}
      >
        <p className="hint">
          Commands run with your user permissions. Dangerous commands follow the Approval policy when enabled.
          This is not a sandbox.
        </p>
        <label className="ui-field">
          <span>Default interpreter</span>
          <select name="shell" defaultValue={configuration.get().shell}>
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
        {limits.map((key) => {
          const { title, description, minimum, maximum } = shellLimits[key];
          return (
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
                defaultValue={configuration.get()[key]}
              />
            </label>
          );
        })}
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
  let result: Record<string, unknown>;
  try {
    result = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return outputBlock(text);
    throw error;
  }
  return outputBlock(format(result));
}

function renderTerminalOutput(tool: ToolView) {
  return renderOutput(tool, ({ status, truncated, output }) => {
    const heading =
      status === 'exited'
        ? 'Terminal exited'
        : status === 'timeout'
          ? 'No output before the wait ended'
          : 'Terminal output';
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
