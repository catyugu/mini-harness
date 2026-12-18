import { CodeBlock, Tag } from '@mini-harness/ui-primitives';
import {
  ToolCard,
  ToolOutput,
  toolView,
  type ToolView,
} from '@mini-harness/tool-presentation/frontend/browser';
import type { SlotComponentPropsOf, PropsLocale, TranslateNS } from '@mini-harness/ui-slots';
import { en, zh } from './browser/locale.ts';
import type { Context } from '@mini-harness/cordis';

function outputBlock(text: string) {
  return <CodeBlock code={text} highlight={false} />;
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
  return <Tag tone={code === 0 ? 'neutral' : 'danger'}>{t('exit', { code })}</Tag>;
}

function registerToolViews(ctx: Context) {
  ctx.locale.register('terminal', { en, zh });
  const slots = ctx.miniSlots;
  function View(props: SlotComponentPropsOf<'conversation.tool-view'> & PropsLocale<'terminal'>) {
    const tool = toolView(props);
    const args = tool.arguments as Record<string, unknown> | undefined;
    const value =
      tool.name === 'shell' ? args?.command : tool.name === 'terminal_open' ? args?.shell : args?.id;
    const preview = typeof value === 'string' ? value : undefined;
    if (tool.name === 'terminal_open' || tool.name === 'terminal_close')
      return <ToolCard {...props} preview={preview} />;
    return (
      <ToolCard {...props} preview={preview} headerAccessory={renderExitCode(tool, props.t)}>
        {(tool.name === 'shell' ? renderResult(tool, props.t) : renderTerminalOutput(tool, props.t)) ?? (
          <ToolOutput tool={tool} text={props.text} />
        )}
      </ToolCard>
    );
  }
  for (const key of ['shell', 'terminal_open', 'terminal_send', 'terminal_read', 'terminal_close'])
    slots.inject('conversation.tool-view', () =>
      slots.register({ name: 'conversation.tool-view', key, locale: 'terminal' }, View),
    );
}

export default { inject: ['miniSlots', 'locale'], apply: registerToolViews };
