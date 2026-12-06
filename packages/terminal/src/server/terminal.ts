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
  /** Reports an infrastructure failure and retires the terminal. */
  failed(terminal: Terminal, error: unknown): void;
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
      try {
        child.write(data);
      } catch (error) {
        callbacks.failed(this, error);
      }
    });
    this.providerReleased = () => callbacks.released(this);
    child.signal.addEventListener('abort', this.providerReleased, { once: true });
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
    if (
      revision !== undefined &&
      (!Number.isSafeInteger(revision) || revision < 0 || revision > this.output.revision)
    )
      throw new DomainError('invalid_input', 'Invalid terminal revision');
    return this.observe(revision, timeoutMs, signal);
  }

  close() {
    return (this.closed ??= this.finishClose());
  }

  private async finishClose() {
    const { status } = this.state;
    this.state = { status: 'closing' };
    this.child.signal.removeEventListener('abort', this.providerReleased);
    this.notify();
    try {
      if (status === 'running') this.child.terminate();
    } finally {
      await this.drained.finally(() => this.output.dispose());
    }
  }

  private async settle() {
    const fail = (error: unknown) => {
      this.callbacks.failed(this, error);
      throw error;
    };
    const [consumption, process] = await Promise.allSettled([
      this.consume().catch(fail),
      this.child.finished.catch(fail),
    ]);
    if (
      this.state.status === 'running' &&
      consumption.status === 'fulfilled' &&
      process.status === 'fulfilled'
    )
      this.state = { status: 'exited', exit: process.value };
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
