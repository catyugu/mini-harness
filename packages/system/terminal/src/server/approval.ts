import type {} from '@mini-harness/conversation-execution/api';
import type { ToolResult } from '@mini-harness/tools/api';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { approvalChoices, type ApprovalChoice, type ShellApproval } from '../shared/approval.ts';
import { dangerousCommand } from './risk.ts';
import type { ShellDialect } from '../shared/dialects.ts';

declare module 'mini-harness/cordis' {
  interface Events {
    'shell/approvals-cleared'(sessionId: string): void | Promise<void>;
    'shell/approvals-changed'(sessionId: string): void;
  }
}

/** Whether a terminal used explicit approval or the conversation's Full access. */
export type TerminalAccess = 'explicit' | 'fullAccess';

export type ShellApprovals = ReturnType<typeof setupApprovals>;

type Grant = Exclude<ApprovalChoice, 'deny'> | 'fullAccess';
type Decision = Grant | 'deny' | 'expired' | 'cancelled';

export class ApprovalDenied extends Error {}

export function toolPermission(
  caller: Context,
  sessionId: string,
  name: string,
): ConversationPermission | undefined {
  const mode = caller.get('harnessConversationPermissions')?.get(sessionId) ?? 'standard';
  if (mode === 'readOnly' || caller.get('harnessToolPolicy')?.(sessionId, { name }) === false) return;
  return mode;
}

export type ToolPermission = NonNullable<ReturnType<typeof toolPermission>>;
type Authorize = () => ToolPermission;

export function setupApprovals(ctx: Context, timeoutMs: number) {
  const sessions = ctx.harnessSessions;
  const pending = new Map<string, { info: ShellApproval; settle: (decision: Decision) => void }>();
  const namespace = 'terminal/grants';
  const key = 'grants';
  interface Grants {
    commands: readonly string[];
    terminal: boolean;
  }
  const grants = (id: string): Grants =>
    sessions.pluginRecords<Grants>(id, namespace, { key })[0]?.data ?? { commands: [], terminal: false };
  const save = (id: string, data: Grants) =>
    sessions.log(id).append({ type: 'plugin-record', namespace, key, category: 'state', data });

  function approvalChanged(sessionId: string) {
    ctx.emit('conversation/input-restriction-changed', sessionId);
    ctx.emit('shell/approvals-changed', sessionId);
    ctx.emit('conversation/waiting-for-user-changed', sessionId);
  }

  const hasPending = (sessionId: string) => {
    for (const { info } of pending.values()) if (info.sessionId === sessionId) return true;
    return false;
  };
  ctx.on('conversation/waiting-for-user', (id) => hasPending(id) || undefined);
  ctx.on('conversation/input-restriction', (id) =>
    hasPending(id)
      ? 'A Terminal approval is pending. Resolve it or stop the response before sending input.'
      : undefined,
  );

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

  function request<T>(approval: Omit<ShellApproval, 'id'>, signal: AbortSignal, accept: (grant: Grant) => T) {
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
    authorize: Authorize,
  ) {
    if (authorize() === 'fullAccess') return;
    const reason = dangerousCommand(source, dialect.id);
    if (!reason) return;
    const key = JSON.stringify([dialect.id, dialect.file, cwd, source]);
    if (grants(sessionId).commands.includes(key)) return;
    await request(
      {
        kind: 'command',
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
          const current = grants(sessionId);
          if (!current.commands.includes(key))
            save(sessionId, { ...current, commands: [...current.commands, key] });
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

      save(sessionId, { ...grants(sessionId), terminal: true });
      try {
        return open('explicit', caller);
      } finally {
        for (const { info, settle } of pending.values()) {
          if (info.kind === 'terminal' && info.sessionId === sessionId) settle('once');
        }
      }
    }

    if (mode === 'fullAccess') return launch('fullAccess');
    if (grants(sessionId).terminal) return launch('once');
    return request(
      {
        kind: 'terminal',
        sessionId,
        cwd: command.cwd,
        interpreter: command.file,
        title: 'Interactive terminal',
        message:
          'Allow interactive programs? A session grant covers pending and future terminals here and in later forks.',
        choices: approvalChoices,
      },
      signal,
      launch,
    );
  }

  function settleSession(sessionId: string, decision: 'fullAccess' | 'cancelled') {
    for (const { info, settle } of pending.values()) if (info.sessionId === sessionId) settle(decision);
  }

  ctx.on('conversation/permission-changed', (id) => {
    const caller = ctx.harnessProfileScopes.context(`session:${id}`);
    for (const { info, settle } of pending.values()) {
      if (info.sessionId !== id) continue;
      const mode = toolPermission(caller, id, info.kind === 'command' ? 'shell' : 'terminal_open');
      if (mode === 'fullAccess') settle('fullAccess');
    }
  });
  ctx.effect(() => {
    const logFault = (event: Event) => settleSession((event as CustomEvent<string>).detail, 'cancelled');
    sessions.events.addEventListener('log-fault', logFault);
    return () => sessions.events.removeEventListener('log-fault', logFault);
  });
  ctx.effect(() =>
    sessions.beforeDelete({
      async quiesce(ids) {
        for (const id of ids) settleSession(id, 'cancelled');
      },
    }),
  );
  ctx.effect(() => () => {
    for (const { settle } of pending.values()) settle('cancelled');
  });
  function decide(id: string, requested: unknown) {
    const request = pending.get(id);
    if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
    const choice = request.info.choices.find((choice) => choice === requested);
    if (!choice) throw new DomainError('invalid_input', 'This approval does not allow that choice');
    sessions.assertAvailable(request.info.sessionId);
    sessions.log(request.info.sessionId).append({
      type: 'plugin-record',
      namespace: 'terminal/approval',
      data: { approval: request.info, choice },
    });
    request.settle(choice);
  }

  async function revoke(sessionId: string) {
    sessions.assertAvailable(sessionId);
    save(sessionId, { commands: [], terminal: false });
    settleSession(sessionId, 'cancelled');
    await ctx.parallel('shell/approvals-cleared', sessionId);
  }

  return {
    command,
    terminal,
    execute,
    list: () => [...pending.values()].map(({ info }) => info),
    decide,
    revoke,
  };
}
