import { randomUUID } from 'node:crypto';
import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessExit, RunningTerminal, TerminalCommand } from '@mini-harness/process/api';
import type { ConversationPermission } from '@mini-harness/conversation-execution/permissions';
import type { SessionChange } from '@mini-harness/sessions/records';
import type { ShellDialect } from '../shared/dialects.ts';
import { ApprovalDenied } from './approval.ts';
import { TerminalOutput } from './terminal-output.ts';

type Access = 'explicit' | 'fullAccess';
type State = { status: 'running' } | { status: 'exited'; exit: ProcessExit } | { status: 'closing' };

const maxTerminals = 8;

class Terminal {
  readonly id = randomUUID();
  private state: State = { status: 'running' };
  private readonly output: TerminalOutput;
  private readonly watchers = new Set<() => void>();
  readonly drained: Promise<void>;
  private readonly providerReleased: () => void;

  constructor(
    readonly sessionId: string,
    readonly shell: ShellDialect,
    readonly cwd: string,
    readonly access: Access,
    private readonly child: RunningTerminal,
    limit: number,
    callbacks: { changed(): void; released(terminal: Terminal): void },
  ) {
    this.output = new TerminalOutput(limit);
    this.providerReleased = () => callbacks.released(this);
    child.signal.addEventListener('abort', this.providerReleased, { once: true });
    child.output.on('data', (chunk: string) => {
      if (this.state.status === 'closing' || !this.output.append(chunk)) return;
      this.notify();
    });
    this.drained = child.finished.then((exit) => {
      if (this.state.status === 'running') this.state = { status: 'exited', exit };
      this.notify();
      callbacks.changed();
    });
  }

  info() {
    return { id: this.id, shell: this.shell, cwd: this.cwd, ...this.state };
  }

  private notify() {
    for (const wake of this.watchers) wake();
  }

  private requireRunning() {
    if (this.state.status !== 'running') throw new DomainError('conflict', 'Terminal is no longer running');
  }

  async send(input: string, cursor: number | undefined, timeoutMs: number, signal: AbortSignal) {
    this.requireRunning();
    const from = cursor ?? this.output.cursor;
    this.output.assertCursor(from);
    this.child.write(input);
    return this.read(from, timeoutMs, signal);
  }

  interrupt() {
    this.requireRunning();
    this.child.interrupt();
  }

  async read(cursor: number, timeoutMs: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.state.status === 'running' && cursor === this.output.cursor && timeoutMs) {
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          this.watchers.delete(wake);
          signal.removeEventListener('abort', wake);
          resolve();
        };
        const timer = setTimeout(wake, timeoutMs);
        this.watchers.add(wake);
        signal.addEventListener('abort', wake, { once: true });
      });
    }
    signal.throwIfAborted();
    if (this.state.status === 'closing') throw new DomainError('not_found', 'Terminal is closed');
    const result = this.output.read(cursor);
    if (this.state.status === 'exited') return { ...result, ...this.state };
    return { ...result, status: result.output || result.truncated ? 'output' : 'timeout' };
  }

  close() {
    if (this.state.status !== 'closing') {
      const { status } = this.state;
      this.state = { status: 'closing' };
      this.child.signal.removeEventListener('abort', this.providerReleased);
      this.notify();
      if (status === 'running') this.child.terminate();
    }
    return this.drained;
  }
}

export function manageTerminals(ctx: Context) {
  const sessions = ctx.harnessSessions;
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

  function requireTerminal(id: string, terminalId: string, mode: ConversationPermission) {
    const terminal = terminals.get(terminalId);
    if (terminal?.sessionId !== id || terminal.info().status === 'closing')
      throw new DomainError('not_found', 'Terminal not found in this conversation');
    if (mode !== 'fullAccess' && terminal.access === 'fullAccess')
      throw new ApprovalDenied('Full access was revoked');
    return terminal;
  }

  function invalidate(id: string) {
    const workspace = sessions.get(id)?.workspaceId;
    if (workspace) ctx.harnessChanges.invalidate('files', workspace);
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
  ctx.effect(() => {
    const changed = (event: Event) => {
      const { id, deleted, commit } = (event as CustomEvent<SessionChange>).detail;
      if (deleted || !terminals.size || (commit && commit.entry.type !== 'plugin-record')) return;
      const affected = new Set(sessions.descendants([id]));
      for (const terminal of terminals.values()) {
        if (!affected.has(terminal.sessionId) || terminal.info().status === 'closing') continue;
        const caller = standing(terminal.sessionId);
        const mode = sessions.logError(id)
          ? 'readOnly'
          : (caller.get('harnessConversationPermissions')?.get(terminal.sessionId) ?? 'standard');
        if (
          mode === 'readOnly' ||
          caller.get('harnessToolPolicy')?.(terminal.sessionId, { name: 'terminal_open' }) === false ||
          (mode !== 'fullAccess' && terminal.access === 'fullAccess')
        )
          retire(terminal);
      }
    };
    sessions.events.addEventListener('change', changed);
    return () => sessions.events.removeEventListener('change', changed);
  });
  ctx.effect(() => async () => {
    await Promise.all([...terminals.values()].map(close));
  });

  return {
    standing,
    requireTerminal,
    invalidate,
    list: (id: string) =>
      mine(id)
        .map((terminal) => terminal.info())
        .filter(({ status }) => status !== 'closing'),
    close,
    open(id: string, shell: ShellDialect, command: TerminalCommand, access: Access, signal: AbortSignal) {
      signal.throwIfAborted();
      if (mine(id).length >= maxTerminals)
        throw new DomainError('conflict', 'Close a terminal before opening another in this conversation');
      const caller = standing(id);
      const mode = ctx.harnessShell.approvals.permission(id, 'terminal_open', signal, caller);
      if (mode !== 'fullAccess' && access === 'fullAccess')
        throw new ApprovalDenied('Full access was revoked');
      const provider = caller.get('harnessProcess');
      if (!provider) throw new DomainError('unavailable', 'Process provider is unavailable');
      const child = provider.startTerminal(command, owner);
      const terminal = new Terminal(id, shell, command.cwd, access, child, ctx.harnessShell.maxOutputBytes, {
        changed: () => invalidate(id),
        released: retire,
      });
      terminals.set(terminal.id, terminal);
      void terminal.drained.catch(() => retire(terminal));
      return terminal.info();
    },
  };
}
