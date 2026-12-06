import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import type { ProcessLaunch } from '@mini-harness/process/api';
import type { ShellDialect } from '../shared/dialects.ts';
import { hasFullAccess, terminalOpenDescriptor, type TerminalGrantSource } from './approval.ts';
import { Terminal } from './terminal.ts';

const maxTerminals = 8;
/** A terminal's output collapses into at most one workspace refresh per window. */
const refreshWindowMs = 250;

export function manageTerminals(ctx: Context, maxOutputBytes: number) {
  const sessions = ctx.harnessSessions;
  const changes = ctx.harnessChanges;
  const terminals = new Map<string, Terminal>();
  const owner = ctx.fiber.signal;
  const standing = (id: string) => ctx.harnessProfileScopes.context(`session:${id}`);
  const mine = (id: string) => [...terminals.values()].filter(({ sessionId }) => sessionId === id);
  const isOperable = (terminal: Terminal) => terminal.status !== 'closing';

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
    if (terminal?.sessionId !== id || !isOperable(terminal))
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
        .filter(({ grantSource }) => grantSource === 'explicit')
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
      if (!affected.has(terminal.sessionId) || !isOperable(terminal)) continue;
      const caller = standing(terminal.sessionId);
      if (
        caller.get('harnessToolPolicy')?.(terminal.sessionId, terminalOpenDescriptor) === false ||
        (terminal.grantSource === 'fullAccess' && !hasFullAccess(caller, terminal.sessionId))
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
    has: (id: string) => mine(id).some(isOperable),
    requireTerminal,
    list: (id: string) =>
      mine(id)
        .filter(isOperable)
        .map((terminal) => terminal.info()),
    close,
    open(
      id: string,
      shell: ShellDialect,
      command: ProcessLaunch,
      grantSource: TerminalGrantSource,
      caller: Context,
    ) {
      if (mine(id).length >= maxTerminals)
        throw new DomainError('conflict', 'Close a terminal before opening another in this conversation');
      const provider = caller.get('harnessProcess');
      if (!provider?.startTerminal)
        throw new DomainError('unavailable', 'The conversation process provider cannot open terminals');
      const child = provider.startTerminal(command, owner);
      const terminal = new Terminal(id, shell, command.cwd, grantSource, child, maxOutputBytes, {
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
