import type { Context } from 'mini-harness/cordis';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { button, field } from '@mini-harness/ui-primitives/primitives';
import { shellLimits } from '../shared/limits.ts';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { ToolView } from '@mini-harness/conversation/browser/history-api';
import { registerApprovals } from './approval.ts';

function registerConfiguration(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), () => {
      const form = document.createElement('form');
      form.className = 'shell-config ui-stack';
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent =
        'Commands run with your user permissions. Standard mode asks before detected dangerous commands; Full access skips this check. This is not a sandbox.';
      form.append(note);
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

function renderResult(tool: ToolView) {
  if (tool.streams) {
    const pre = document.createElement('pre');
    pre.className = 'code-block';
    pre.textContent = (tool.streams.stdout ?? '') + (tool.streams.stderr ?? '');
    return pre;
  }
  const result =
    typeof tool.content === 'string'
      ? tool.content
      : tool.content
          ?.filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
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

function registerPermissionActions(ctx: Context) {
  const conversation = ctx.miniConversation;
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.permission-actions', (signal) => {
      const clear = button('Clear approved commands');
      clear.classList.add('shell-clear-approvals');
      const render = () => {
        clear.hidden = !conversation.get().session;
      };
      conversation.subscribe(['session'], render, signal);
      render();
      clear.onclick = async () => {
        const session = conversation.get().session;
        if (!session) return;
        clear.disabled = true;
        try {
          await browserRequest(ctx, '/sessions/' + session.id + '/shell/approved-commands', {
            method: 'DELETE',
            signal,
          });
          conversation.report('Approved Shell commands cleared.');
        } catch (error) {
          if (!signal.aborted) conversation.report(error instanceof Error ? error : new Error(String(error)));
        } finally {
          clear.disabled = false;
        }
      };
      return clear;
    }),
  );
}

const setup = async (ctx: Context) => {
  await registerApprovals(ctx);
  ctx.inject(['miniConversation', 'miniSlots', 'miniPrimitives'], registerPermissionActions);
  ctx.inject(['miniSettingsRegistry', 'miniPrimitives'], registerConfiguration);
  ctx.effect(() => ctx.miniMessages.registerTool('shell', renderResult));
  ctx.effect(() => ctx.miniMessages.registerTool('shell', renderExitCode, 'summary'));
  ctx.effect(() => ctx.miniMessages.registerTool('shell', renderInput, 'input'));
  ctx.effect(() => ctx.miniMessages.registerTool('shell', renderDiagnostics, 'diagnostics'));
};
export default { inject: ['miniMessages', 'miniProjections'], provide: [], apply: setup };
