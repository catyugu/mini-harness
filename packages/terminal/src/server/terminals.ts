import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import type { ProcessLaunch } from '@mini-harness/process/api';
import type { ShellDialect } from '../shared/dialects.ts';
import { ApprovalDenied, type ShellApprovals, type TerminalAccess } from './approval.ts';
import { Terminal } from './terminal.ts';

const maxTerminals = 8;
/** A terminal's output collapses into at most one workspace refresh per window. */
const refreshWindowMs = 250;

export function manageTerminals(ctx: Context, approvals: ShellApprovals, maxOutputBytes: number) {
  const sessions = ctx.harnessSessions;
  const changes = ctx.harnessChanges;
  const terminals = new Map<string, Terminal>();
  const owner = ctx.fiber.signal;
  const standing = (id: string) => ctx.harnessProfileScopes.context(`session:${id}`);
  const mine = (id: string) => [...terminals.values()].filter(({ sessionId }) => sessionId === id);

  async function close(terminal: Terminal) {
    try {
      await terminal.close();
    } finally {
      terminals.delete(terminal.id);
    }
  }

  function retire(terminal: Terminal) {
    void close(terminal).catch((error) => ctx.logger.error(error));
  }

  function requireTerminal(id: string, terminalId: string) {
    const terminal = terminals.get(terminalId);
    if (terminal?.sessionId !== id || terminal.status === 'closing')
      throw new DomainError('not_found', 'Terminal not found in this conversation');
    return terminal;
  }

  const refreshes = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * Terminal activity only hints that files changed, and a refresh reads the
   * current state, so one refresh per window covers a burst of output.
   */
  function invalidate(id: string) {
    if (owner.aborted) return;
    const workspace = sessions.get(id)?.workspaceId;
    if (!workspace || refreshes.has(workspace)) return;
    const timer = setTimeout(() => {
      refreshes.delete(workspace);
      changes.invalidate('files', workspace);
    }, refreshWindowMs);
    timer.unref();
    refreshes.set(workspace, timer);
  }

  ctx.on('shell/approvals-cleared', async (id) => {
    await Promise.all(
      mine(id)
        .filter(({ access }) => access === 'explicit')
        .map(close),
    );
  });
  ctx.effect(() =>
    sessions.beforeDelete({
      async quiesce(ids) {
        const removed = new Set(ids);
        await Promise.all(
          [...terminals.values()].filter(({ sessionId }) => removed.has(sessionId)).map(close),
        );
      },
    }),
  );
  ctx.on('conversation/permission-changed', (id) => {
    if (!terminals.size) return;
    const affected = new Set(sessions.descendants([id]));
    for (const terminal of terminals.values()) {
      if (!affected.has(terminal.sessionId) || terminal.status === 'closing') continue;
      const caller = standing(terminal.sessionId);
      const mode = caller.get('harnessConversationPermissions')?.get(terminal.sessionId) ?? 'standard';
      if (
        mode === 'readOnly' ||
        caller.get('harnessToolPolicy')?.(terminal.sessionId, { name: 'terminal_open' }) === false ||
        (mode !== 'fullAccess' && terminal.access === 'fullAccess')
      )
        retire(terminal);
    }
  });
  ctx.effect(() => {
    const logFault = (event: Event) => mine((event as CustomEvent<string>).detail).forEach(retire);
    sessions.events.addEventListener('log-fault', logFault);
    return () => sessions.events.removeEventListener('log-fault', logFault);
  });
  ctx.effect(() => async () => {
    for (const timer of refreshes.values()) clearTimeout(timer);
    refreshes.clear();
    await Promise.all([...terminals.values()].map(close));
  });

  return {
    standing,
    has: (id: string) => mine(id).some(({ status }) => status !== 'closing'),
    requireTerminal,
    list: (id: string) =>
      mine(id)
        .map((terminal) => terminal.info())
        .filter(({ status }) => status !== 'closing'),
    close,
    open(
      id: string,
      shell: ShellDialect,
      command: ProcessLaunch,
      access: TerminalAccess,
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const caller = standing(id);
      // An approval can wait for the user, so the conversation is validated again
      // right before a process starts.
      const mode = approvals.permission(id, 'terminal_open', signal, caller);
      if (mode !== 'fullAccess' && access === 'fullAccess')
        throw new ApprovalDenied('Full access was revoked');
      if (mine(id).length >= maxTerminals)
        throw new DomainError('conflict', 'Close a terminal before opening another in this conversation');
      const provider = caller.get('harnessProcess');
      if (!provider?.startTerminal)
        throw new DomainError('unavailable', 'The conversation process provider cannot open terminals');
      const child = provider.startTerminal(command, owner);
      const terminal = new Terminal(id, shell, command.cwd, access, child, maxOutputBytes, {
        filesChanged: () => invalidate(id),
        released: retire,
        failed(terminal, error) {
          ctx.logger.error(error);
          retire(terminal);
        },
      });
      terminals.set(terminal.id, terminal);
      return terminal.info();
    },
  };
}
