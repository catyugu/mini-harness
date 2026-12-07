import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { button, field } from '@mini-harness/ui-primitives/primitives';
import type { PluginConfiguration } from '@mini-harness/plugin-api/plugin-configuration';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { defaultShell, type ShellDialect, type ShellInfo, type ShellSetting } from '../shared/dialects.ts';
import { shellLimits } from '../shared/limits.ts';
import { registerApprovals } from './approval.ts';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), (signal) => {
      const container = document.createElement('div');
      const status = document.createElement('p');
      status.className = 'hint';
      status.setAttribute('role', 'status');
      status.textContent = 'Loading interpreters…';
      container.append(status);
      void browserRequest<ShellInfo[]>(ctx, '/shell/dialects', { signal })
        .then((shells) => {
          if (!signal.aborted) container.replaceChildren(configurationForm(configuration, shells));
        })
        .catch((error) => {
          if (!signal.aborted) status.textContent = String(error);
        });
      return container;
    }),
  );
}

function caption(title: string, description: string) {
  const node = document.createElement('span');
  const name = document.createElement('strong');
  name.textContent = title;
  const hint = document.createElement('small');
  hint.textContent = description;
  node.append(name, hint);
  return node;
}

function configurationForm(configuration: PluginConfiguration, shells: ShellInfo[]) {
  const form = document.createElement('form');
  form.className = 'shell-config ui-stack';
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent =
    'Commands run with your user permissions. Standard mode asks before detected dangerous commands; Full access skips this check. This is not a sandbox.';
  const shell = document.createElement('select');
  shell.add(new Option('Platform default', defaultShell));
  const configured = configuration.get<Partial<Record<ShellDialect, string>>>('executables') ?? {};
  const interpreters = document.createElement('div');
  interpreters.className = 'ui-stack';
  for (const { id, title, executable } of shells) {
    shell.add(new Option(title + (executable ? '' : ' (unavailable)'), id));
    const input = document.createElement('input');
    input.type = 'text';
    input.name = id;
    input.value = configured[id] ?? '';
    input.placeholder = executable ?? 'Not found';
    const hint = executable ? 'Detected executable, or type a path to use instead' : 'Not found';
    interpreters.append(field(caption(title, hint), input));
  }
  shell.value = configuration.get<ShellSetting>('shell');
  form.append(note, field('Default interpreter', shell), interpreters);
  const limits = Object.entries(shellLimits);
  for (const [key, { title, description, minimum, maximum }] of limits) {
    const input = document.createElement('input');
    input.type = 'number';
    input.required = true;
    input.name = key;
    input.min = String(minimum);
    input.max = String(maximum);
    input.valueAsNumber = configuration.get<number>(key);
    form.append(field(caption(title, description), input));
  }
  const save = button('Save configuration', 'primary');
  save.type = 'submit';
  const status = document.createElement('p');
  status.className = 'hint form-error';
  status.setAttribute('role', 'status');
  form.append(save, status);
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    status.textContent = '';
    try {
      const data = new FormData(form);
      await configuration.patch({
        shell: shell.value,
        executables: Object.fromEntries(
          shells.map(({ id }) => [id, (data.get(id) as string).trim()]).filter(([, path]) => path),
        ),
        ...Object.fromEntries(limits.map(([key]) => [key, Number(data.get(key))])),
      });
      status.textContent = 'Saved.';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      save.disabled = false;
    }
  };
  return form;
}

function outputBlock(text: string) {
  const pre = document.createElement('pre');
  pre.className = 'code-block';
  pre.textContent = text;
  return pre;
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
  const node = document.createElement('span');
  node.className = 'tool-exit-code';
  node.textContent = 'Exit ' + code;
  if (code !== 0) node.dataset.failed = 'true';
  return node;
}

function renderInput({ arguments: args }: ToolView) {
  if (!args || typeof args !== 'object' || !('command' in args) || typeof args.command !== 'string') return;
  const node = document.createElement('span');
  node.textContent = args.command;
  return node;
}

function renderDiagnostics({ details }: ToolView) {
  const paths = [details?.stdoutOverflow, details?.stderrOverflow].filter((path) => typeof path === 'string');
  if (!paths.length) return;
  const node = document.createElement('span');
  node.textContent = paths.join(' · ');
  return node;
}

const setup = (ctx: Context) => {
  ctx.inject(['miniSelection', 'miniShellApprovals', 'miniSlots', 'miniPrimitives'], registerApprovals);
  ctx.inject(['miniSettingsRegistry', 'miniPrimitives'], registerConfiguration);
  ctx.effect(() =>
    ctx.miniMessages.registerRecord(
      toolRecordOwner,
      'shell',
      toolCard({
        output: renderResult,
        summary: renderExitCode,
      }),
    ),
  );
  for (const name of ['terminal_send', 'terminal_read']) {
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(toolRecordOwner, name, toolCard({ output: renderTerminalOutput })),
    );
  }
  for (const [field, render] of Object.entries({
    input: renderInput,
    summary: renderExitCode,
    diagnostics: renderDiagnostics,
  })) {
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(toolRecordOwner, field + ':shell', ({ content }) =>
        render(content as ToolView),
      ),
    );
  }
};
export default { inject: ['miniMessages', 'miniShellApprovals'], provide: [], apply: setup };
