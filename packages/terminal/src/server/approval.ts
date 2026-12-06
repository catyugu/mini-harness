import type {} from '@mini-harness/conversation/session-data';
import type { ToolResult } from '@mini-harness/tools/api';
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

/** Whether a terminal used explicit approval or the conversation's Full access. */
export type TerminalAccess = 'explicit' | 'fullAccess';

export type ShellApprovals = ReturnType<typeof setupApprovals>;

type ApprovalKind = 'command' | 'terminal';
type Grant = Exclude<ApprovalChoice, 'deny'> | 'fullAccess';
type Decision = Grant | 'deny' | 'expired' | 'cancelled';

export class ApprovalDenied extends Error {}

export function toolPermission(caller: Context, sessionId: string, name: string) {
  const mode = caller.get('harnessConversationPermissions')?.get(sessionId) ?? 'standard';
  if (mode === 'readOnly' || caller.get('harnessToolPolicy')?.(sessionId, { name }) === false) return;
  return mode;
}

export type ToolPermission = NonNullable<ReturnType<typeof toolPermission>>;
type Authorize = () => ToolPermission;

export function setupApprovals(ctx: Context, timeoutMs: number) {
  const sessions = ctx.harnessSessions;
  const changes = ctx.harnessChanges;
  const pending = new Map<
    string,
    { kind: ApprovalKind; info: ShellApproval; settle: (decision: Decision) => void }
  >();
  const approvedCommands = new Map<string, Set<string>>();
  const approvedTerminals = new Set<string>();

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
    const mode = toolPermission(caller, sessionId, name);
    if (!mode) throw new ApprovalDenied('Tool denied by conversation policy: ' + name);
    return mode;
  }

  function execute(
    sessionId: string,
    name: string,
    signal: AbortSignal,
    caller: Context,
    invoke: (authorize: Authorize) => Promise<ToolResult>,
  ): Promise<ToolResult> {
    return invoke(() => permission(sessionId, name, signal, caller)).catch((error: unknown) => {
      if (!(error instanceof ApprovalDenied)) throw error;
      return { state: 'denied', content: [{ type: 'text', text: error.message }] };
    });
  }

  function request<T>(
    kind: ApprovalKind,
    approval: Omit<ShellApproval, 'id'>,
    signal: AbortSignal,
    accept: (grant: Grant) => T,
  ) {
    signal.throwIfAborted();
    const { sessionId } = approval;
    return new Promise<T>((resolve, reject) => {
      const info = { id: randomUUID(), ...approval };
      const settle = (decision: Decision) => {
        pending.delete(info.id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        switch (decision) {
          case 'once':
          case 'session':
          case 'fullAccess':
            // Apply the grant before a later revocation can observe it.
            try {
              resolve(accept(decision));
            } catch (error) {
              reject(error);
            }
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
        approvalChanged(sessionId);
      };
      const abort = () => settle('cancelled');
      const timer = setTimeout(() => settle('expired'), timeoutMs);
      timer.unref();
      signal.addEventListener('abort', abort, { once: true });
      pending.set(info.id, { kind, info, settle });
      approvalChanged(sessionId);
    });
  }

  async function command(
    sessionId: string,
    cwd: string,
    dialect: { id: ShellDialect; file: string },
    source: string,
    signal: AbortSignal,
    authorize: Authorize,
  ) {
    if (authorize() === 'fullAccess') return;
    const reason = dangerousCommand(source, dialect.id);
    if (!reason) return;
    const key = JSON.stringify([dialect.id, dialect.file, cwd, source]);
    if (approvedCommands.get(sessionId)?.has(key)) return;
    await request(
      'command',
      {
        sessionId,
        cwd,
        interpreter: dialect.file,
        title: 'Dangerous command: ' + reason,
        message: source,
        choices: approvalChoices,
      },
      signal,
      (grant) => {
        const mode = authorize();
        if (grant === 'fullAccess' && mode !== 'fullAccess')
          throw new ApprovalDenied('Full access was revoked');
        if (grant === 'session') {
          const commands = approvedCommands.get(sessionId) ?? new Set<string>();
          commands.add(key);
          approvedCommands.set(sessionId, commands);
        }
      },
    );
  }

  async function terminal<T>(
    sessionId: string,
    command: { cwd: string; file: string },
    signal: AbortSignal,
    mode: ToolPermission,
    open: (access: TerminalAccess, caller: Context) => T,
  ): Promise<T> {
    function launch(grant: Grant) {
      // Resolve standing permissions again after the wait, before granting access or starting the process.
      const caller = ctx.harnessProfileScopes.context(`session:${sessionId}`);
      const current = permission(sessionId, 'terminal_open', signal, caller);
      if (grant === 'fullAccess' && current !== 'fullAccess')
        throw new ApprovalDenied('Full access was revoked');
      if (grant !== 'session') return open(grant === 'fullAccess' ? 'fullAccess' : 'explicit', caller);

      approvedTerminals.add(sessionId);
      try {
        return open('explicit', caller);
      } finally {
        for (const { kind, info, settle } of pending.values()) {
          if (kind === 'terminal' && info.sessionId === sessionId) settle('once');
        }
      }
    }

    if (mode === 'fullAccess') return launch('fullAccess');
    if (approvedTerminals.has(sessionId)) return launch('once');
    return request(
      'terminal',
      {
        sessionId,
        cwd: command.cwd,
        interpreter: command.file,
        title: 'Interactive terminal',
        message:
          'Allow interactive programs? A session grant covers pending and future terminals in this conversation.',
        choices: approvalChoices,
      },
      signal,
      launch,
    );
  }

  function settleSession(sessionId: string, decision: 'fullAccess' | 'cancelled') {
    for (const { info, settle } of pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  function clearSession(sessionId: string) {
    approvedCommands.delete(sessionId);
    approvedTerminals.delete(sessionId);
    settleSession(sessionId, 'cancelled');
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
        for (const id of ids) clearSession(id);
      },
    }),
  );
  ctx.effect(() => () => {
    approvedCommands.clear();
    approvedTerminals.clear();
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
          clearSession(params.id);
          await ctx.parallel('shell/approvals-cleared', params.id);
          return { ok: true };
        },
      ),
    );
  });
  return { command, terminal, execute };
}
