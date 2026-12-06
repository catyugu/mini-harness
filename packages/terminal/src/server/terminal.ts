import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessExit, RunningTerminal } from '@mini-harness/process/api';
import type { ShellDialect } from '../shared/dialects.ts';
import type { TerminalAccess } from './approval.ts';
import { TerminalOutput } from './terminal-output.ts';

type State = { status: 'running' } | { status: 'exited'; exit: ProcessExit } | { status: 'closing' };

export interface TerminalCallbacks {
  /** Terminal activity may have changed the workspace's files. */
  filesChanged(): void;
  /** The provider released the native resource, so the terminal has no future. */
  released(terminal: Terminal): void;
  /** The terminal stopped consuming or reaping its process, so it ends there. */
  failed(error: unknown): void;
}

/**
 * One persistent terminal: it parses the PTY stream into a screen, publishes
 * parsing progress as a revision and keeps that screen readable after exit.
 */
export class Terminal {
  readonly id = randomUUID();
  /** Settles after the process stopped and its remaining output was parsed or discarded. */
  readonly drained: Promise<void>;
  private state: State = { status: 'running' };
  private readonly output: TerminalOutput;
  private readonly watchers = new Set<() => void>();
  private readonly providerReleased: () => void;
  /** The process end, which stays unknown when its resources cannot be released. */
  private readonly reaped: Promise<ProcessExit>;
  private closed?: Promise<void>;

  constructor(
    readonly sessionId: string,
    readonly shell: ShellDialect,
    readonly cwd: string,
    readonly access: TerminalAccess,
    private readonly child: RunningTerminal,
    limit: number,
    private readonly callbacks: TerminalCallbacks,
  ) {
    // The headless terminal answers queries, such as the cursor position, as a
    // real one would. Such a reply is addressed to the program that asked, and
    // only the native terminal can say whether that program is still there.
    this.output = new TerminalOutput(child.size, limit, (data) => {
      child.write(data);
    });
    this.providerReleased = () => callbacks.released(this);
    child.signal.addEventListener('abort', this.providerReleased, { once: true });
    this.reaped = child.finished.then(
      (status) => status,
      (error: unknown) => {
        callbacks.failed(error);
        return { code: null, signal: null };
      },
    );
    // Parsing is asynchronous, so consuming the stream in order is what bounds
    // the unparsed backlog.
    this.drained = this.settle();
  }

  get status() {
    return this.state.status;
  }

  info() {
    return { id: this.id, shell: this.shell, cwd: this.cwd, ...this.state };
  }

  async send(input: string, timeoutMs: number, signal: AbortSignal) {
    signal.throwIfAborted();
    const revision = this.output.revision;
    if (!this.child.write(input)) throw new DomainError('conflict', 'Terminal is no longer accepting input');
    this.callbacks.filesChanged();
    return this.observe(revision, timeoutMs, signal);
  }

  async read(revision: number | undefined, timeoutMs: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (revision !== undefined) this.output.assertRevision(revision);
    return this.observe(revision, timeoutMs, signal);
  }

  close() {
    if (this.state.status !== 'closing') {
      const { status } = this.state;
      this.state = { status: 'closing' };
      this.child.signal.removeEventListener('abort', this.providerReleased);
      this.notify();
      if (status === 'running') this.child.terminate();
    }
    this.closed ??= this.drained.then(() => this.output.dispose());
    return this.closed;
  }

  /** Runs the terminal until its screen is final, releasing it on every path. */
  private async settle() {
    try {
      await this.consume();
    } catch (error) {
      // A screen that stopped updating is not the terminal's state, so the
      // terminal ends instead of reporting output it no longer follows.
      this.callbacks.failed(error);
      this.child.terminate();
    }
    const exit = await this.reaped;
    if (this.state.status === 'running') this.state = { status: 'exited', exit };
    this.notify();
    this.callbacks.filesChanged();
  }

  private async consume() {
    for await (const chunk of this.child.output) {
      // A closing terminal discards its screen, so remaining output is drained
      // rather than parsed.
      if (this.state.status === 'closing') continue;
      await this.output.append(String(chunk));
      this.notify();
      this.callbacks.filesChanged();
    }
  }

  /**
   * Projects the screen, waiting for parsing progress after `revision` when it
   * is the current one. Without a revision the caller asks for the screen as it
   * is now.
   */
  private async observe(revision: number | undefined, timeoutMs: number, signal: AbortSignal) {
    const waiting = revision !== undefined && revision === this.output.revision && timeoutMs > 0;
    if (waiting && this.state.status === 'running') await this.waitForOutput(timeoutMs, signal);
    signal.throwIfAborted();
    if (this.state.status === 'closing') throw new DomainError('not_found', 'Terminal is closed');
    const snapshot = this.output.snapshot();
    if (this.state.status === 'exited') return { ...snapshot, ...this.state };
    return { ...snapshot, status: waiting && snapshot.revision === revision ? 'timeout' : 'output' };
  }

  private waitForOutput(timeoutMs: number, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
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

  private notify() {
    for (const wake of this.watchers) wake();
  }
}
