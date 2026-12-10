import './style.css';
import {
  toolCard,
  toolRecordOwner,
  type ToolView,
} from '@mini-harness/client-conversation/browser/tool-record';
import type { Context } from 'mini-harness/cordis';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { ShellInfo } from '@mini-harness/terminal/dialects';

declare module 'mini-harness/cordis' {
  interface Context {
    miniTerminalDialects(signal: AbortSignal): Promise<ShellInfo[]>;
  }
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
  provide: ['miniTerminalDialects'],
  apply(ctx: Context) {
    ctx.provide('miniTerminalDialects', (signal: AbortSignal) =>
      browserRequest<ShellInfo[]>(ctx, '/shell/dialects', { signal }),
    );
    ctx.inject(['miniMessages'], registerToolViews);
  },
};
