import { defineTool, type ToolResult } from '@mini-harness/tools/api';
import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessCommand } from '@mini-harness/process-execution/api';
import { Type } from 'typebox';
import { runShellCommand } from './command.ts';
import { ApprovalDenied } from '@mini-harness/approvals/api';
import { dangerousCommand } from './risk.ts';

export function setup(ctx: Context) {
  ctx.effect(() => ctx.harnessChanges.register('files'));
  const workspace = ctx.harnessSessions;
  const approvedCommands = new Map<string, Set<string>>();
  ctx.effect(() =>
    workspace.beforeDelete({
      async quiesce(ids) {
        for (const id of ids) approvedCommands.delete(id);
      },
    }),
  );
  ctx.effect(() => () => approvedCommands.clear());
  ctx.inject(['harnessRoutes'], (web) => {
    web.effect(() =>
      web.harnessRoutes.register('DELETE', '/api/sessions/:id/shell/approved-commands', ({ params }) => {
        workspace.assertAvailable(params.id);
        approvedCommands.delete(params.id);
        return { ok: true };
      }),
    );
  });
  const windows = process.platform === 'win32';
  const options = ctx.fiber.effectiveConfig as {
    timeoutMs: number;
    approvalTimeoutMs: number;
    maxOutputBytes: number;
  };
  const tool = (sessionId: string, caller = ctx) =>
    defineTool({
      name: 'shell',
      label: 'Shell',
      description:
        (windows ? 'Run a cmd.exe command' : 'Run a /bin/sh command') +
        ' in the workspace. For long builds or tests, use start_background and set timeoutMs as needed.',
      parameters: Type.Object(
        {
          command: Type.String({ minLength: 1, maxLength: 16000 }),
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
      background: true,
      execute: async (args, { signal, write, update, executionScope }): Promise<ToolResult> => {
        const cwd = workspace.workspacePath(sessionId);
        if (!cwd) throw new DomainError('unavailable', 'Shell requires a workspace');
        const checkPermission = () => {
          signal.throwIfAborted();
          if (caller.get('harnessToolPolicy')?.(sessionId, { name: 'shell' }) === false)
            throw new Error('Tool denied by conversation policy: shell');
        };
        checkPermission();
        if (workspace.assertAvailable(sessionId).permission === 'standard') {
          const risk = dangerousCommand(args.command);
          const key = JSON.stringify([cwd, args.command]);
          if (risk && !approvedCommands.get(sessionId)?.has(key)) {
            update({ state: 'awaiting-user' });
            try {
              const grant = await ctx.harnessApprovalRequests.request(
                sessionId,
                {
                  title: 'Dangerous command: ' + risk,
                  message: args.command,
                  choices: ['deny', 'session', 'once'],
                  context: cwd,
                  timeoutMs: options.approvalTimeoutMs,
                  followFullAccess: true,
                },
                signal,
                executionScope,
              );
              checkPermission();
              workspace.assertAvailable(sessionId);
              if (grant === 'session') {
                const commands = approvedCommands.get(sessionId) ?? new Set<string>();
                commands.add(key);
                approvedCommands.set(sessionId, commands);
              }
            } catch (error) {
              if (!(error instanceof ApprovalDenied)) throw error;
              return { state: 'denied', content: [{ type: 'text', text: error.message }] };
            }
            update({ state: 'running' });
          }
        }
        const execution = caller.get('harnessProcess');
        if (!execution) throw new Error('Process execution is unavailable');
        const attachments = ctx.harnessSessions.attachmentDirectory(sessionId);
        const { maxOutputBytes } = options;
        const timeoutMs = args.timeoutMs ?? options.timeoutMs;
        const env = { ...process.env };
        if (attachments) env.MINI_HARNESS_ATTACHMENTS = attachments;
        else delete env.MINI_HARNESS_ATTACHMENTS;
        if (windows) env.PYTHONIOENCODING = 'utf-8';
        const command: ProcessCommand = windows
          ? {
              file: env.ComSpec || 'cmd.exe',
              args: ['/d', '/s', '/c', '"chcp 65001>nul && ' + args.command + '"'],
              cwd,
              env,
              windowsVerbatimArguments: true,
            }
          : { file: '/bin/sh', args: ['-c', args.command], cwd, env };
        try {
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
          const workspaceId = workspace.get(sessionId)?.workspaceId;
          if (workspaceId) ctx.harnessChanges.invalidate('files', workspaceId);
        }
      },
    });
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'shell',
      resolve: tool,
      visible: (id) => Boolean(workspace.get(id)?.workspaceId),
    }),
  );
}
