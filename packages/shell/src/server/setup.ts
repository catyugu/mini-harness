import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachmentIdPattern } from '@mini-harness/sessions/persistence';
import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { Type } from 'typebox';
import { runShellCommand } from './command.ts';
import { ApprovalDenied, setupApprovals } from './approval.ts';
import { discoverShells, shellArgument, shellEnvironment } from './dialects.ts';
import { defaultShell, shellDialects, type ShellDialect } from '../shared/dialects.ts';

declare module 'mini-harness/cordis' {
  interface Context {
    harnessShell: {
      shells: ReturnType<typeof discoverShells>;
      approvals: ReturnType<typeof setupApprovals>;
      maxOutputBytes: number;
    };
  }
}

export function setup(ctx: Context) {
  ctx.effect(() => ctx.harnessChanges.register('files'));
  const sessions = ctx.harnessSessions;
  const options = ctx.fiber.effectiveConfig as {
    shell: ShellDialect | typeof defaultShell;
    timeoutMs: number;
    approvalTimeoutMs: number;
    maxOutputBytes: number;
  };
  const approvals = setupApprovals(ctx, options.approvalTimeoutMs);
  const shells = discoverShells(options.shell);
  ctx.provide('harnessShell', { shells, approvals, maxOutputBytes: options.maxOutputBytes });
  ctx.inject(['harnessRoutes'], (web) => {
    web.effect(() => web.harnessRoutes.register('GET', '/api/shell/dialects', () => shells.available));
  });
  if (!shells.available.length) return;
  const tool = (sessionId: string, caller = ctx) =>
    defineTool({
      name: 'shell',
      label: 'Shell',
      description:
        'Run a one-shot command in the workspace. Configured default: ' +
        shellDialects[shells.defaultId] +
        '. Available interpreters: ' +
        shells.available.join(', ') +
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
      tags: ['background'],
      execute: async (args, { signal, write }): Promise<ToolResult> => {
        const cwd = sessions.workspacePath(sessionId);
        if (!cwd) throw new DomainError('unavailable', 'Shell requires a workspace');
        const dialect = shells.select(args.shell);
        try {
          await approvals.command(sessionId, cwd, dialect, args.command, signal, caller);
        } catch (error) {
          if (!(error instanceof ApprovalDenied)) throw error;
          return { state: 'denied', content: [{ type: 'text', text: error.message }] };
        }
        const execution = caller.get('harnessProcess');
        if (!execution) throw new Error('Process execution is unavailable');
        const attachments = args.attachmentIds ?? [];
        const directory = attachments.length
          ? await mkdtemp(join(tmpdir(), 'mini-harness-attachments-'))
          : undefined;
        const { maxOutputBytes } = options;
        const timeoutMs = args.timeoutMs ?? options.timeoutMs;
        const env = shellEnvironment();
        try {
          if (directory) {
            for (const id of attachments) {
              signal.throwIfAborted();
              const bytes = sessions.readAttachment(sessionId, id);
              if (!bytes) throw new DomainError('not_found', 'Missing uploaded attachment: ' + id);
              await writeFile(join(directory, id), bytes, { mode: 0o600, flag: 'wx', signal });
            }
            env.MINI_HARNESS_ATTACHMENTS = directory;
          }
          const command = dialect.command(args.command, cwd, env);
          const startedAt = performance.now();
          const output = await runShellCommand(execution, command, timeoutMs, maxOutputBytes, signal, write);
          const cancelled = output.reason === 'cancelled';
          return {
            content: [{ type: 'text', text: JSON.stringify(output) }],
            summary: output.reason ?? 'Exit ' + output.code,
            state: cancelled ? 'cancelled' : output.reason || output.code !== 0 ? 'error' : 'finished',
            detailKeys: ['exitCode', 'timeoutMs', 'stdoutOverflow', 'stderrOverflow'],
            details: {
              ...output,
              timeoutMs,
              exitCode: output.code,
            },
            elapsedMs: performance.now() - startedAt,
          };
        } finally {
          if (directory) await rm(directory, { recursive: true, force: true });
          const workspaceId = sessions.get(sessionId)?.workspaceId;
          if (workspaceId) ctx.harnessChanges.invalidate('files', workspaceId);
        }
      },
    });
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'shell',
      resolve: tool,
      visible: (id) => Boolean(sessions.get(id)?.workspaceId),
    }),
  );
}
