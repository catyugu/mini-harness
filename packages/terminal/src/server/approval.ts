import type {} from '@mini-harness/conversation/session-data';
import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type ApprovalChoice, type ShellApproval } from '../shared/approval.ts';
import { dangerousCommand } from './risk.ts';
import type { ShellDialect } from '../shared/dialects.ts';

declare module 'mini-harness/cordis' {
  interface Events {
    'shell/approvals-cleared'(sessionId: string): void | Promise<void>;
  }
}

/** A terminal's grant: one approval for this resource, or the conversation's Full access. */
export type TerminalAccess = 'explicit' | 'fullAccess';

export interface ShellApprovals {
  command(
    sessionId: string,
    cwd: string,
    dialect: { id: ShellDialect; file: string },
    source: string,
    signal: AbortSignal,
    caller: Context,
  ): Promise<void>;
  terminal(
    sessionId: string,
    cwd: string,
    interpreter: string,
    signal: AbortSignal,
    mode: ConversationPermission,
  ): Promise<TerminalAccess>;
  permission(sessionId: string, name: string, signal: AbortSignal, caller: Context): ConversationPermission;
}

type Grant = Exclude<ApprovalChoice, 'deny'> | 'fullAccess';
type Decision = Grant | 'deny' | 'expired' | 'cancelled';

export class ApprovalDenied extends Error {}

export function setupApprovals(ctx: Context, timeoutMs: number) {
  const sessions = ctx.harnessSessions;
  const changes = ctx.harnessChanges;
  const pending = new Map<string, { info: ShellApproval; settle: (decision: Decision) => void }>();
  const approvedCommands = new Map<string, Set<string>>();

  function approvalChanged(sessionId: string) {
    changes.invalidate('shell-approvals', sessionId);
    changes.invalidate('sessions', sessionId);
  }

  ctx.on('conversation/waiting-for-user', (sessionId) => {
    for (const { info } of pending.values()) if (info.sessionId === sessionId) return true;
  });

  function permission(sessionId: string, name: string, signal: AbortSignal, caller: Context) {
    signal.throwIfAborted();
    sessions.assertAvailable(sessionId);
    if (name === 'terminal_open' && sessions.logError(sessionId))
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
    const mode = caller.get('harnessConversationPermissions')?.get(sessionId) ?? 'standard';
    if (mode === 'readOnly' || caller.get('harnessToolPolicy')?.(sessionId, { name }) === false)
      throw new ApprovalDenied('Tool denied by conversation policy: ' + name);
    return mode;
  }

  function request(approval: Omit<ShellApproval, 'id'>, signal: AbortSignal) {
    signal.throwIfAborted();
    const { sessionId } = approval;
    return new Promise<Grant>((resolve, reject) => {
      const info = { id: randomUUID(), ...approval };
      const settle = (decision: Decision) => {
        pending.delete(info.id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        approvalChanged(sessionId);
        switch (decision) {
          case 'once':
          case 'session':
          case 'fullAccess':
            resolve(decision);
            break;
          case 'deny':
            reject(new ApprovalDenied('Execution denied by user'));
            break;
          case 'expired':
            reject(new ApprovalDenied('User approval expired'));
            break;
          case 'cancelled':
            reject(new DOMException('Operation cancelled', 'AbortError'));
        }
      };
      const abort = () => settle('cancelled');
      const timer = setTimeout(() => settle('expired'), timeoutMs);
      timer.unref();
      signal.addEventListener('abort', abort, { once: true });
      pending.set(info.id, { info, settle });
      approvalChanged(sessionId);
    });
  }

  async function command(
    sessionId: string,
    cwd: string,
    dialect: { id: ShellDialect; file: string },
    source: string,
    signal: AbortSignal,
    caller: Context,
  ) {
    if (permission(sessionId, 'shell', signal, caller) === 'fullAccess') return;
    const reason = dangerousCommand(source, dialect.id);
    if (!reason) return;
    const key = JSON.stringify([dialect.id, dialect.file, cwd, source]);
    if (approvedCommands.get(sessionId)?.has(key)) return;
    const grant = await request(
      {
        sessionId,
        cwd,
        interpreter: dialect.file,
        title: 'Dangerous command: ' + reason,
        message: source,
        choices: approvalChoices,
      },
      signal,
    );
    const mode = permission(sessionId, 'shell', signal, caller);
    if (grant === 'fullAccess' && mode !== 'fullAccess') throw new ApprovalDenied('Full access was revoked');
    if (grant === 'session') {
      const commands = approvedCommands.get(sessionId) ?? new Set<string>();
      commands.add(key);
      approvedCommands.set(sessionId, commands);
    }
  }

  async function terminal(
    sessionId: string,
    cwd: string,
    interpreter: string,
    signal: AbortSignal,
    mode: ConversationPermission,
  ): Promise<TerminalAccess> {
    if (mode === 'fullAccess') return 'fullAccess';
    const grant = await request(
      {
        sessionId,
        cwd,
        interpreter,
        title: 'Interactive terminal',
        message: 'Allow this interactive terminal to run programs until it is closed?',
        choices: ['deny', 'once'],
      },
      signal,
    );
    // The request can settle with Full access when the conversation upgrades
    // while it waits; the caller re-validates the conversation before it starts
    // the terminal.
    return grant === 'fullAccess' ? 'fullAccess' : 'explicit';
  }

  function settleSession(sessionId: string, decision: 'fullAccess' | 'cancelled') {
    for (const { info, settle } of pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  ctx.on('conversation/permission-changed', (id) => {
    if (ctx.get('harnessConversationPermissions')?.get(id) === 'fullAccess') settleSession(id, 'fullAccess');
  });
  ctx.effect(() => changes.register('shell-approvals'));
  ctx.effect(() => {
    const logFault = (event: Event) => settleSession((event as CustomEvent<string>).detail, 'cancelled');
    sessions.events.addEventListener('log-fault', logFault);
    return () => sessions.events.removeEventListener('log-fault', logFault);
  });
  ctx.effect(() =>
    sessions.beforeDelete({
      async quiesce(ids) {
        for (const id of ids) {
          approvedCommands.delete(id);
          settleSession(id, 'cancelled');
        }
      },
    }),
  );
  ctx.effect(() => () => {
    approvedCommands.clear();
    for (const { settle } of pending.values()) settle('cancelled');
  });
  ctx.inject(['harnessRoutes'], (web) => {
    web.effect(() =>
      web.harnessRoutes.register('GET', '/api/shell/approvals', () =>
        [...pending.values()].map(({ info }) => info),
      ),
    );
    web.effect(() =>
      web.harnessRoutes.register('POST', '/api/shell/approvals', async ({ body }) => {
        const input = (await body()) as { id?: unknown; choice?: unknown } | null;
        if (typeof input?.id !== 'string')
          throw new DomainError('invalid_input', 'Choose an approval decision');
        const request = pending.get(input.id);
        if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
        const choice = request.info.choices.find((choice) => choice === input.choice);
        if (!choice) throw new DomainError('invalid_input', 'This approval does not allow that choice');
        request.settle(choice);
        return { ok: true };
      }),
    );
    web.effect(() =>
      web.harnessRoutes.register(
        'DELETE',
        '/api/sessions/:id/shell/approved-commands',
        async ({ params }) => {
          sessions.assertAvailable(params.id);
          approvedCommands.delete(params.id);
          settleSession(params.id, 'cancelled');
          await ctx.parallel('shell/approvals-cleared', params.id);
          return { ok: true };
        },
      ),
    );
  });
  return { command, terminal, permission };
}
