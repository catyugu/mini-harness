import { toolCard, toolRecordOwner, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { button, field } from '@mini-harness/ui-primitives/primitives';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { defaultShell, type ShellDialect, type ShellInfo, type ShellSetting } from '../shared/dialects.ts';
import { shellLimits } from '../shared/limits.ts';
import { registerApprovals } from './approval.ts';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), (signal) => {
      const form = document.createElement('form');
      form.className = 'shell-config ui-stack';
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent =
        'Commands run with your user permissions. Standard mode asks before detected dangerous commands; Full access skips this check. This is not a sandbox.';
      form.append(note);
      const current = configuration.get<ShellSetting>('shell');
      const configured = configuration.get<Partial<Record<ShellDialect, string>>>('executables') ?? {};
      const shell = document.createElement('select');
      shell.name = 'shell';
      shell.add(new Option('Platform default', defaultShell));
      if (current !== defaultShell) shell.add(new Option(current, current));
      shell.value = current;
      form.append(field('Default interpreter', shell));
      const interpreters = document.createElement('div');
      interpreters.className = 'ui-stack';
      form.append(interpreters);
      const paths = new Map<ShellDialect, HTMLInputElement>();
      let loaded = false;
      void browserRequest<ShellInfo[]>(ctx, '/shell/dialects', { signal }).then(
        (shells) => {
          loaded = true;
          const selected = shell.value;
          shell.length = 1;
          for (const info of shells)
            shell.add(new Option(info.title + (info.available ? '' : ' (unavailable)'), info.id));
          if (current !== defaultShell && !shells.some(({ id }) => id === current))
            shell.add(new Option(current + ' (unavailable)', current));
          shell.value = selected;
          for (const info of shells) {
            const input = document.createElement('input');
            input.type = 'text';
            input.value = configured[info.id] ?? '';
            input.placeholder = info.executable ?? 'Not found';
            paths.set(info.id, input);
            const caption = document.createElement('span');
            const name = document.createElement('strong');
            name.textContent = info.title;
            const hint = document.createElement('small');
            hint.textContent = info.available
              ? 'Detected executable, or type a path to use instead'
              : 'Not found';
            caption.append(name, hint);
            interpreters.append(field(caption, input));
          }
        },
        (error) => {
          if (!signal.aborted) status.textContent = String(error);
        },
      );
      function limit(key: keyof typeof shellLimits) {
        const { title, description, minimum, maximum } = shellLimits[key];
        const input = document.createElement('input');
        input.type = 'number';
        input.required = true;
        input.min = String(minimum);
        input.max = String(maximum);
        input.valueAsNumber = configuration.get<number>(key);
        const caption = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = title;
        const hint = document.createElement('small');
        hint.textContent = description;
        caption.append(name, hint);
        form.append(field(caption, input));
        return input;
      }
      const timeout = limit('timeoutMs');
      const approvalTimeout = limit('approvalTimeoutMs');
      const output = limit('maxOutputBytes');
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
          await configuration.patch({
            shell: shell.value,
            ...(loaded
              ? {
                  executables: Object.fromEntries(
                    [...paths].map(([id, input]) => [id, input.value.trim()]).filter(([, file]) => file),
                  ),
                }
              : {}),
            timeoutMs: timeout.valueAsNumber,
            approvalTimeoutMs: approvalTimeout.valueAsNumber,
            maxOutputBytes: output.valueAsNumber,
          });
          status.textContent = 'Saved.';
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
          save.disabled = false;
        }
      };
      return form;
    }),
  );
}

function resultText(tool: ToolView) {
  return tool.content?.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n');
}

function renderTerminalOutput(tool: ToolView) {
  const result = resultText(tool);
  if (!result) return;
  const pre = document.createElement('pre');
  pre.className = 'code-block';
  try {
    const snapshot = JSON.parse(result);
    const status =
      snapshot.status === 'exited'
        ? 'Terminal exited'
        : snapshot.status === 'timeout'
          ? 'No output before the wait ended'
          : 'Terminal output';
    pre.textContent = [status, snapshot.truncated ? '[Earlier output truncated]' : '', snapshot.output]
      .filter(Boolean)
      .join('\n');
  } catch {
    pre.textContent = result;
  }
  return pre;
}

function renderResult(tool: ToolView) {
  if (tool.streams) {
    const pre = document.createElement('pre');
    pre.className = 'code-block';
    pre.textContent = (tool.streams.stdout ?? '') + (tool.streams.stderr ?? '');
    return pre;
  }
  const result = resultText(tool);
  if (!result) return;
  const pre = document.createElement('pre');
  pre.className = 'code-block';
  try {
    const output = JSON.parse(result);
    pre.textContent =
      'Exit ' +
      output.code +
      '\n' +
      (output.stdout ?? '') +
      (output.stdoutOverflow ? '\n[Remaining stdout: ' + output.stdoutOverflow + ']' : '') +
      (output.stderr ? '\n' + output.stderr : '') +
      (output.stderrOverflow ? '\n[Remaining stderr: ' + output.stderrOverflow + ']' : '');
  } catch {
    pre.textContent = result;
  }
  return pre;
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

const setup = async (ctx: Context) => {
  await registerApprovals(ctx);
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
export default { inject: ['miniMessages', 'miniProjections'], provide: [], apply: setup };
