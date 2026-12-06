import type {} from '@mini-harness/conversation/session-data';
import type {} from '@mini-harness/conversation-execution/permissions';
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
            reject(
              new ApprovalDenied(
                info.kind === 'terminal' ? 'Terminal denied by user' : 'Command denied by user',
              ),
            );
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
      { sessionId, cwd, kind: 'command', interpreter: dialect.file, command: source, reason },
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
    caller: Context,
  ) {
    if (permission(sessionId, 'terminal_open', signal, caller) === 'fullAccess') return 'fullAccess';
    const grant = await request(
      {
        kind: 'terminal',
        sessionId,
        cwd,
        interpreter,
        command: '',
        reason: 'Allow this interactive terminal to run programs until it is closed?',
      },
      signal,
    );
    const mode = permission(sessionId, 'terminal_open', signal, caller);
    if (grant !== 'fullAccess') return 'explicit';
    if (mode !== 'fullAccess') throw new ApprovalDenied('Full access was revoked');
    return 'fullAccess';
  }

  function settleSession(sessionId: string, decision: 'fullAccess' | 'cancelled') {
    for (const { info, settle } of pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  ctx.effect(() => changes.register('shell-approvals'));
  ctx.effect(() => {
    const changed = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail.deleted) return;
      const { id } = event.detail;
      if (sessions.logError(id)) settleSession(id, 'cancelled');
      else if (pending.size && ctx.get('harnessConversationPermissions')?.get(id) === 'fullAccess')
        settleSession(id, 'fullAccess');
    };
    sessions.events.addEventListener('change', changed);
    return () => sessions.events.removeEventListener('change', changed);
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
        if (typeof input?.id !== 'string' || !approvalChoices.some((choice) => choice === input.choice))
          throw new DomainError('invalid_input', 'Choose an approval decision');
        const request = pending.get(input.id);
        if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
        if (request.info.kind === 'terminal' && input.choice === 'session')
          throw new DomainError('invalid_input', 'Terminal approval applies to one terminal');
        request.settle(input.choice as ApprovalChoice);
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
          for (const { info, settle } of pending.values()) {
            if (info.sessionId === params.id && info.kind === 'terminal') settle('cancelled');
          }
          await ctx.parallel('shell/approvals-cleared', params.id);
          return { ok: true };
        },
      ),
    );
  });
  return { command, terminal, permission };
}
