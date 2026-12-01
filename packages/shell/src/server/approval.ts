import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type ApprovalChoice, type ShellApproval } from '../shared/approval.ts';

type Grant = Exclude<ApprovalChoice, 'deny'>;
type Decision = ApprovalChoice | 'expired' | 'cancelled';

export class ApprovalDenied extends Error {}

class ShellApprovals {
  private readonly pending = new Map<string, { info: ShellApproval; settle: (decision: Decision) => void }>();

  constructor(private readonly changed: (sessionId: string) => void) {}

  list() {
    return [...this.pending.values()].map(({ info }) => info);
  }

  request(
    sessionId: string,
    cwd: string,
    command: string,
    reason: string,
    timeoutMs: number,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    return new Promise<Grant>((resolve, reject) => {
      const info = { id: randomUUID(), sessionId, cwd, command, reason };
      const settle = (decision: Decision) => {
        this.pending.delete(info.id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        this.changed(sessionId);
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
      this.pending.set(info.id, { info, settle });
      this.changed(sessionId);
    });
  }

  decide(id: string, choice: ApprovalChoice) {
    const request = this.pending.get(id);
    if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
    request.settle(choice);
  }

  settleSession(sessionId: string, decision: 'once' | 'cancelled') {
    for (const { info, settle } of this.pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  close() {
    for (const { settle } of this.pending.values()) settle('cancelled');
  }
}

export function setupApprovals(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const changes = ctx.harnessChanges;
  const approvals = new ShellApprovals((id) => changes.invalidate('shell-approvals', id));
  ctx.effect(() => changes.register('shell-approvals'));
  ctx.effect(() => {
    const changed = (event: Event) => {
      if (event instanceof CustomEvent && sessions.get(event.detail.id)?.permission === 'fullAccess')
        approvals.settleSession(event.detail.id, 'once');
    };
    sessions.events.addEventListener('change', changed);
    return () => sessions.events.removeEventListener('change', changed);
  });
  ctx.effect(() =>
    sessions.beforeDelete({
      async quiesce(ids) {
        for (const id of ids) approvals.settleSession(id, 'cancelled');
      },
    }),
  );
  ctx.effect(() => () => approvals.close());
  ctx.inject(['harnessRoutes'], (web) => {
    web.effect(() => web.harnessRoutes.register('GET', '/api/shell/approvals', () => approvals.list()));
    web.effect(() =>
      web.harnessRoutes.register('POST', '/api/shell/approvals', async ({ body }) => {
        const input = (await body()) as { id?: unknown; choice?: unknown } | null;
        if (typeof input?.id !== 'string' || !approvalChoices.some((choice) => choice === input.choice))
          throw new DomainError('invalid_input', 'Choose an approval decision');
        approvals.decide(input.id, input.choice as ApprovalChoice);
        return { ok: true };
      }),
    );
  });
  return approvals;
}
