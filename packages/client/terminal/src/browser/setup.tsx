import './style.css';
import type { ToolView, ToolViewProps } from '@mini-harness/client-conversation/browser/tool-view';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import type { Context } from 'mini-harness/cordis';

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

function renderTerminalOutput(tool: ToolView, t: TranslateNS<'terminal'>) {
  return renderOutput(tool, ({ status, truncated, output }) => {
    let heading = t('terminalOutput');
    if (status === 'exited') heading = t('terminalExited');
    else if (status === 'timeout') heading = t('noOutput');
    return [heading, truncated ? t('truncated') : '', output].filter(Boolean).join('\n');
  });
}

function renderResult(tool: ToolView, t: TranslateNS<'terminal'>) {
  if (tool.streams) return outputBlock((tool.streams.stdout ?? '') + (tool.streams.stderr ?? ''));
  return renderOutput(
    tool,
    ({ code, stdout, stderr, stdoutOverflow, stderrOverflow }) =>
      t('exit', { code: String(code) }) +
      '\n' +
      (stdout ?? '') +
      (stdoutOverflow ? '\n' + t('remainingStdout', { path: String(stdoutOverflow) }) : '') +
      (stderr ? '\n' + stderr : '') +
      (stderrOverflow ? '\n' + t('remainingStderr', { path: String(stderrOverflow) }) : ''),
  );
}

function renderExitCode({ details }: ToolView, t: TranslateNS<'terminal'>) {
  const code = details?.exitCode;
  if (typeof code !== 'number') return;
  return (
    <span className="tool-exit-code" data-failed={code !== 0 ? 'true' : undefined}>
      {t('exit', { code })}
    </span>
  );
}

function registerToolViews(ctx: Context) {
  ctx.locale.register('terminal', { en, zh });
  const t = ctx.locale.bind('terminal');
  const slots = ctx.miniSlots;
  const Output = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t }) => renderResult(tool, t),
    'terminal',
  );
  const Summary = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t }) => renderExitCode(tool, t),
    'terminal',
  );
  slots.register(
    'tool.call.toolview',
    slots.factory('tool.call.card', { output: Output, summary: Summary }),
    {
      key: 'shell',
      metadata: {
        title: { en: 'Shell command', zh: '命令执行' },
        input({ arguments: args }) {
          if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string')
            return args.command;
        },
        summary({ details }) {
          if (typeof details?.exitCode === 'number') return t('exit', { code: details.exitCode });
        },
        diagnostics({ details }) {
          const paths = [details?.stdoutOverflow, details?.stderrOverflow].filter(
            (path) => typeof path === 'string',
          );
          if (paths.length) return paths.join(' · ');
        },
      },
    },
  );
  const TerminalOutput = slots.bind(
    (_owner: Observable<ToolViewProps>) => ({}),
    ({ tool, t }) => renderTerminalOutput(tool, t),
    'terminal',
  );
  for (const name of ['terminal_send', 'terminal_read'])
    slots.register('tool.call.toolview', slots.factory('tool.call.card', { output: TerminalOutput }), {
      key: name,
      metadata: { title: { en: 'Terminal', zh: '终端' } },
    });
}
export default { inject: ['miniSlots', 'locale'], apply: registerToolViews };
