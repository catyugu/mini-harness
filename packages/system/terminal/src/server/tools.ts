import { defineTool, type ToolResult } from '@mini-harness/tools';
import type { Context, Plugin } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { defineConfig } from '@mini-harness/platform/config';
import { Type } from 'typebox';
import { createShellRunner } from './command.ts';
import type { ApprovalService } from '@mini-harness/approval';
import { dangerousCommand, riskTitle } from './risk.ts';
import { discoverShells, shellArgument, shellEnvironment } from './dialects.ts';
import { registerTerminalTools } from './terminal-tools.ts';
import { ConfigSchema, type ShellDialect, type ShellInfo, type ShellSetting } from '../index.ts';

export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessSessions', 'harnessProcess', 'harnessTools'],
  provide: ['harnessTerminal'],
  apply,
} satisfies Plugin.Object;

function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/terminal/configuration');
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
  const runShellCommand = createShellRunner(options.maxOutputBytes);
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
        const approvals: ApprovalService | undefined = ctx.get('harnessApprovals');
        const risk = approvals && dangerousCommand(args.command, dialect.id);
        const launch = async (): Promise<ToolResult> => {
          const env = shellEnvironment();
          const command = {
            file: dialect.file,
            args: dialect.command(args.command, env),
            cwd,
            env,
            ...(dialect.windowsVerbatimArguments === undefined
              ? {}
              : { windowsVerbatimArguments: dialect.windowsVerbatimArguments }),
          };
          const timeoutMs = args.timeoutMs ?? options.timeoutMs;
          assertAllowed();
          const startedAt = performance.now();
          try {
            const output = await runShellCommand(execution, command, timeoutMs, signal, write);
            let state: ToolResult['state'] = 'finished';
            if (output.reason === 'cancelled') state = 'cancelled';
            else if (output.reason || output.code !== 0) state = 'error';
            return {
              content: [{ type: 'text', text: JSON.stringify(output) }],
              summary: output.reason ?? 'Exit ' + output.code,
              state,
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
                title: riskTitle(risk),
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

declare module '@mini-harness/cordis' {
  interface Context {
    harnessTerminal: {
      dialects(): ShellInfo[];
    };
  }
}
