import type {} from '@mini-harness/conversation/display-events';
import type {} from '@mini-harness/conversation-execution/permissions';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type ApprovalChoice, type ShellApproval } from '../shared/approval.ts';
import { dangerousCommand } from './risk.ts';

type Grant = Exclude<ApprovalChoice, 'deny'>;
type Decision = ApprovalChoice | 'expired' | 'cancelled';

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

  async function authorize(
    sessionId: string,
    cwd: string,
    command: string,
    signal: AbortSignal,
    caller: Context,
  ) {
    const checkPermission = () => {
      signal.throwIfAborted();
      if (caller.get('harnessToolPolicy')?.(sessionId, { name: 'shell' }) === false)
        throw new Error('Tool denied by conversation policy: shell');
      sessions.assertAvailable(sessionId);
      return caller.get('harnessConversationPermissions')?.get(sessionId) ?? 'standard';
    };
    if (checkPermission() !== 'standard') return;
    const reason = dangerousCommand(command);
    if (!reason) return;
    const key = JSON.stringify([cwd, command]);
    if (approvedCommands.get(sessionId)?.has(key)) return;

    const grant = await new Promise<Grant>((resolve, reject) => {
      const info = { id: randomUUID(), sessionId, cwd, command, reason };
      const settle = (decision: Decision) => {
        pending.delete(info.id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        approvalChanged(sessionId);
        switch (decision) {
          case 'once':
          case 'session':
            resolve(decision);
            break;
          case 'deny':
            reject(new ApprovalDenied('Command denied by user'));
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
    checkPermission();
    if (grant === 'session') {
      const commands = approvedCommands.get(sessionId) ?? new Set<string>();
      commands.add(key);
      approvedCommands.set(sessionId, commands);
    }
  }

  function settleSession(sessionId: string, decision: 'once' | 'cancelled') {
    for (const { info, settle } of pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  ctx.effect(() => changes.register('shell-approvals'));
  ctx.effect(() => {
    const changed = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail.deleted) return;
      const { id } = event.detail;
      if (sessions.logError(id)) settleSession(id, 'cancelled');
      else if (pending.size && ctx.get('harnessConversationPermissions')?.get(id) === 'fullAccess')
        settleSession(id, 'once');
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
        request.settle(input.choice as ApprovalChoice);
        return { ok: true };
      }),
    );
    web.effect(() =>
      web.harnessRoutes.register('DELETE', '/api/sessions/:id/shell/approved-commands', ({ params }) => {
        sessions.assertAvailable(params.id);
        approvedCommands.delete(params.id);
        return { ok: true };
      }),
    );
  });
  return { authorize };
}
