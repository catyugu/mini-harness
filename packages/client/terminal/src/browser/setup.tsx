import './style.css';
import type { ToolPartProps, ToolView } from '@mini-harness/client-conversation/browser/tool-presentation';
import type { SlotOwnerProps, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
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
    (_owner: ToolPartProps) => ({}),
    ({ tool, children, t }) =>
      (tool.name === 'shell' ? renderResult(tool, t) : renderTerminalOutput(tool, t)) ?? children,
    'terminal',
  );
  const Summary = slots.bind(
    (_owner: ToolPartProps) => ({}),
    ({ tool, children, t }) => renderExitCode(tool, t) ?? children,
    'terminal',
  );
  const View = slots.bind(
    (_owner: SlotViewProps & SlotOwnerProps<'conversation.tool-view'>) => ({}),
    ({ record, sessionId, renderFactorySlot }) =>
      renderFactorySlot(
        'conversation.tool-card',
        { record, sessionId },
        { slots: { output: Output, summary: Summary } },
      ),
    'terminal',
  );
  for (const key of ['shell', 'terminal_send', 'terminal_read'])
    slots.register('conversation.tool-view', View, { key });
  const presentation = ctx.miniToolLabels;
  presentation.register('input:shell', ({ arguments: args }) => {
    if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string')
      return args.command;
  });
  presentation.register('summary:shell', ({ details }) => {
    if (typeof details?.exitCode === 'number') return t('exit', { code: details.exitCode });
  });
  presentation.register('diagnostics:shell', ({ details }) => {
    const paths = [details?.stdoutOverflow, details?.stderrOverflow].filter(
      (path) => typeof path === 'string',
    );
    if (paths.length) return paths.join(' · ');
  });
}
export default { inject: ['miniToolLabels', 'miniSlots', 'locale'], apply: registerToolViews };
