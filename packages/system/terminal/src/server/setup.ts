import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachmentIdPattern } from '@mini-harness/sessions/persistence';
import { defineTool, type ToolResultInput } from '@mini-harness/tools/api';
import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { Type } from 'typebox';
import { runShellCommand } from './command.ts';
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
  registerTerminalTools(ctx, shells, options.maxOutputBytes);
  const tool = (sessionId: string, caller: Context) =>
    defineTool({
      name: 'shell',
      label: 'Shell',
      description:
        'Run a one-shot command in the workspace. Configured default: ' +
        shells.defaultTitle +
        '. For long builds or tests, use start_background and set timeoutMs as needed.',
      parameters: Type.Object(
        {
          command: Type.String({ minLength: 1, maxLength: 16000 }),
          shell: shellArgument(shells.available),
          attachmentIds: Type.Optional(
            Type.Array(Type.String({ pattern: attachmentIdPattern.source }), {
              uniqueItems: true,
              description:
                'Committed upload IDs needed by this command. The files are named by ID in MINI_HARNESS_ATTACHMENTS.',
            }),
          ),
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
        const { signal, write, denial } = invocation;
        const { workspaceId } = sessions.assertAvailable(sessionId);
        const cwd = sessions.workspacePath(sessionId);
        if (!cwd) throw new DomainError('unavailable', 'Shell requires a workspace');
        const dialect = shells.select(args.shell);
        const execution = caller.get('harnessProcess');
        if (!execution) throw new Error('Process execution is unavailable');
        const approvals = ctx.get('harnessApprovals');
        const risk = approvals && dangerousCommand(args.command, dialect.id);
        const launch = async (): Promise<ToolResultInput> => {
          const attachments = args.attachmentIds ?? [];
          const rejection = denial();
          if (rejection) return rejection;
          const directory = attachments.length
            ? await mkdtemp(join(tmpdir(), 'mini-harness-attachments-'))
            : undefined;
          try {
            const env = shellEnvironment();
            if (directory) {
              for (const id of attachments) {
                const rejection = denial();
                if (rejection) return rejection;
                const bytes = sessions.readAttachment(sessionId, id);
                if (!bytes) throw new DomainError('not_found', 'Missing uploaded attachment: ' + id);
                await writeFile(join(directory, id), bytes, { mode: 0o600, flag: 'wx', signal });
              }
              env.MINI_HARNESS_ATTACHMENTS = directory;
            }
            const command = {
              file: dialect.file,
              args: dialect.command(args.command, env),
              cwd,
              env,
              windowsVerbatimArguments: dialect.windowsVerbatimArguments,
            };
            const timeoutMs = args.timeoutMs ?? options.timeoutMs;
            const rejection = denial();
            if (rejection) return rejection;
            const startedAt = performance.now();
            try {
              const output = await runShellCommand(
                execution,
                command,
                timeoutMs,
                options.maxOutputBytes,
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
                detailKeys: ['exitCode', 'timeoutMs', 'stdoutOverflow', 'stderrOverflow'],
                details: { ...output, timeoutMs, exitCode: output.code },
                elapsedMs: performance.now() - startedAt,
              };
            } finally {
              if (workspaceId) ctx.emit('workspace/files-changed', workspaceId);
            }
          } finally {
            if (directory) await rm(directory, { recursive: true, force: true });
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
    visible: (id) => Boolean(ctx.get('harnessWorkspaces') && sessions.get(id)?.workspaceId),
  });
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessTerminal: {
      dialects(): ShellInfo[];
    };
  }
}
