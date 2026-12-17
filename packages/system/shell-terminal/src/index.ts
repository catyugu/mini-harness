import { defineTool, type ToolResult } from '@mini-harness/tools';
import type { Context, Plugin } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { defineConfig } from '@mini-harness/plugin-config';
import { Type, type Static } from 'typebox';
import { createShellRunner } from './command.ts';
import type { ApprovalService } from '@mini-harness/approval';
import { discoverShells, shellArgument, shellEnvironment } from './dialects.ts';
import { registerTerminalTools } from './terminal-tools.ts';
import { ConfigSchema, type ShellInfo } from '@mini-harness/terminal';

export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessSessions', 'harnessProfileScopes', 'harnessProcess', 'harnessTools'],
  provide: ['harnessTerminal'],
  apply,
} satisfies Plugin.Object;

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/terminal/frontend/browser/configuration');
  const sessions = ctx.harnessSessions;
  function configure(options: Static<typeof ConfigSchema>) {
    const shells = discoverShells(options.shell, options.executables);
    const runShellCommand = createShellRunner(options.maxOutputBytes);
    return { shells, runShellCommand, timeoutMs: options.timeoutMs, maxOutputBytes: options.maxOutputBytes };
  }
  let current = configure(ctx.fiber.effectiveConfig as Static<typeof ConfigSchema>);
  ctx.on('internal/update', (next) => {
    current = configure(next as Static<typeof ConfigSchema>);
  });
  ctx.provide('harnessTerminal', { dialects: () => current.shells.info() });
  registerTerminalTools(ctx, () => current);
  const tool = (sessionId: string, caller: Context) =>
    defineTool({
      name: 'shell',
      label: 'Shell',
      description:
        'Run a one-shot command in the working directory. Configured default: ' +
        current.shells.defaultTitle +
        '. For long builds or tests, use start_background and set timeoutMs as needed.',
      parameters: Type.Object(
        {
          command: Type.String({ minLength: 1, maxLength: 16000 }),
          shell: shellArgument(current.shells.available),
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
        const { shells, runShellCommand, timeoutMs: defaultTimeout } = current;
        const dialect = shells.select(args.shell);
        const execution = caller.get('harnessProcess');
        if (!execution) throw new Error('Process execution is unavailable');
        const approvals: ApprovalService | undefined = caller.get('harnessApprovals');
        const request = caller.get('harnessTerminalApprovalPolicy')?.({
          type: 'shell',
          sessionId,
          cwd,
          dialect: dialect.id,
          executable: dialect.file,
          command: args.command,
        });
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
          const timeoutMs = args.timeoutMs ?? defaultTimeout;
          assertAllowed();
          const startedAt = performance.now();
          try {
            const output = await runShellCommand(execution, command, timeoutMs, signal, write);
            let state: ToolResult['state'] = 'finished';
            if (output.failure) state = 'error';
            else if (output.reason === 'cancelled') state = 'cancelled';
            else if (output.reason || output.code !== 0) state = 'error';
            return {
              content: [{ type: 'text', text: JSON.stringify(output) }],
              summary: output.failure ?? output.reason ?? 'Exit ' + output.code,
              state,
              details: {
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
        return approvals && request ? approvals.request(sessionId, request, invocation, launch) : launch();
      },
    });
  ctx.harnessTools.register({
    name: 'shell',
    visible: () => current.shells.available.length > 0,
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
