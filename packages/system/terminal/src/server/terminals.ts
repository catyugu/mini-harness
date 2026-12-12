import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ProcessLaunch, ProcessPort } from '@mini-harness/process/api';
import type { ShellDialect } from '../shared/dialects.ts';
import type { ApprovalGrant } from '@mini-harness/approval/shared';
import type {} from '@mini-harness/approval/api';
import type {} from '@mini-harness/tool-policy/permissions';
import { Terminal } from './terminal.ts';

const maxTerminals = 8;
/** A terminal's output collapses into at most one workspace refresh per window. */
const refreshWindowMs = 250;

export function manageTerminals(ctx: Context, maxOutputBytes: number) {
  const sessions = ctx.harnessSessions;
  const terminals = new Map<string, Terminal>();
  const owner = ctx.fiber.signal;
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
  function filesChanged(id: string) {
    if (owner.aborted) return;
    const workspace = sessions.get(id)?.workspaceId;
    if (!workspace || refreshes.has(workspace)) return;
    const timer = setTimeout(() => {
      refreshes.delete(workspace);
      ctx.emit('workspace/files-changed', workspace);
    }, refreshWindowMs);
    timer.unref();
    refreshes.set(workspace, timer);
  }

  async function closeAll(selected: Terminal[]) {
    const settled = await Promise.allSettled(selected.map(close));
    const errors = settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
    if (errors.length) throw new AggregateError(errors, 'Terminal cleanup failed');
  }

  ctx.effect(() => {
    const unregister = sessions.registerResources({
      drain: (ids) => closeAll([...terminals.values()].filter(({ sessionId }) => ids.includes(sessionId))),
    });
    return () => {
      for (const timer of refreshes.values()) clearTimeout(timer);
      refreshes.clear();
      return closeAll([...terminals.values()]).finally(unregister);
    };
  });
  ctx.on('conversation/permission-changed', (id, mode) => {
    if (mode === 'readOnly') mine(id).filter(isOperable).forEach(retire);
  });
  ctx.inject(['harnessApprovals'], (ctx) => {
    for (const terminal of terminals.values()) {
      if (
        isOperable(terminal) &&
        terminal.access === 'automatic' &&
        ctx.harnessApprovals.getMode(terminal.sessionId) === 'standard'
      )
        retire(terminal);
    }
  });
  ctx.on('approval/mode-changed', (id, mode) => {
    if (mode === 'standard')
      mine(id)
        .filter((terminal) => isOperable(terminal) && terminal.access === 'automatic')
        .forEach(retire);
  });
  ctx.on('session/log-fault', (id) => mine(id).forEach(retire));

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
      access: ApprovalGrant,
      start: NonNullable<ProcessPort['startTerminal']>,
    ) {
      owner.throwIfAborted();
      if (mine(id).length >= maxTerminals)
        throw new DomainError('conflict', 'Close a terminal before opening another in this conversation');
      const child = start(command, owner);
      const terminal = new Terminal(id, shell, command.cwd, access, child, maxOutputBytes, {
        filesChanged: () => filesChanged(id),
        released: retire,
        stalled: (terminal) =>
          ctx.logger.warn('Terminal %s did not report exit and was closed without draining', terminal.id),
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
