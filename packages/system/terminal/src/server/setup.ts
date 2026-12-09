import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import type { Context } from 'mini-harness/cordis';
import { Type } from 'typebox';
import { runShellCommand } from './command.ts';
import { systemAnsiEncoding } from './encoding.ts';
import type {} from '@mini-harness/approval/api';
import { dangerousCommand } from './risk.ts';
import { discoverShells, shellArgument, shellEnvironment } from './dialects.ts';
import { registerTerminalTools } from './terminal-tools.ts';
import type { ShellDialect, ShellInfo, ShellSetting } from '../shared/dialects.ts';

export function setup(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const options = ctx.fiber.effectiveConfig as {
    shell: ShellSetting;
    executables?: Partial<Record<ShellDialect, string>>;
    timeoutMs: number;
    maxOutputBytes: number;
  };
  const shells = discoverShells(options.shell, options.executables);
  ctx.provide('harnessTerminal', { dialects: shells.info });
  if (!shells.available.length) return;
  const legacyEncoding = systemAnsiEncoding();
  registerTerminalTools(ctx, shells, options.maxOutputBytes);
  const tool = (sessionId: string, caller: Context) =>
    defineTool({
      name: 'shell',
      label: 'Shell',
      description:
        'Run a one-shot command in the working directory. Configured default: ' +
        shells.defaultTitle +
        '. For long builds or tests, use start_background and set timeoutMs as needed.',
      parameters: Type.Object(
        {
          command: Type.String({ minLength: 1, maxLength: 16000 }),
          shell: shellArgument(shells.available),
          timeoutMs: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 86400000,
              description: 'Command timeout in milliseconds; defaults to the Shell plugin setting.',
            }),
          ),
        },
        { additionalProperties: false },
      ),
      access: 'normal',
      tags: ['background'],
      async execute(args, invocation) {
        const { signal, write, assertAllowed } = invocation;
        sessions.assertAvailable(sessionId);
        const cwd = sessions.workingDirectory(sessionId);
        const dialect = shells.select(args.shell);
        const execution = caller.get('harnessProcess');
        if (!execution) throw new Error('Process execution is unavailable');
        const approvals = ctx.get('harnessApprovals');
        const risk = approvals && dangerousCommand(args.command, dialect.id);
        const launch = async (): Promise<ToolResult> => {
          const env = shellEnvironment();
          const command = {
            file: dialect.file,
            args: dialect.command(args.command, env),
            cwd,
            env,
            windowsVerbatimArguments: dialect.windowsVerbatimArguments,
          };
          const timeoutMs = args.timeoutMs ?? options.timeoutMs;
          assertAllowed();
          const startedAt = performance.now();
          try {
            const output = await runShellCommand(
              execution,
              command,
              { timeoutMs, maxOutputBytes: options.maxOutputBytes, legacyEncoding },
              signal,
              write,
            );
            return {
              content: [{ type: 'text', text: JSON.stringify(output) }],
              summary: output.reason ?? 'Exit ' + output.code,
              state:
                output.reason === 'cancelled'
                  ? 'cancelled'
                  : output.reason || output.code !== 0
                    ? 'error'
                    : 'finished',
              displayDetails: {
                exitCode: output.code,
                timeoutMs,
                stdoutOverflow: output.stdoutOverflow,
                stderrOverflow: output.stderrOverflow,
              },
              elapsedMs: performance.now() - startedAt,
            };
          } finally {
            const workspaceId = sessions.get(sessionId)?.workspaceId;
            if (workspaceId) ctx.emit('workspace/files-changed', workspaceId);
          }
        };
        return approvals && risk
          ? approvals.request(
              sessionId,
              {
                key: JSON.stringify(['shell', dialect.id, dialect.file, cwd, args.command]),
                source: dialect.file + ' · ' + cwd,
                title: 'Dangerous command: ' + risk,
                message: args.command,
              },
              invocation,
              launch,
            )
          : launch();
      },
    });
  ctx.harnessTools.register({
    name: 'shell',
    resolve: tool,
  });
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessTerminal: {
      dialects(): ShellInfo[];
    };
  }
}
