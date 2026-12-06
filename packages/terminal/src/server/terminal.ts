import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessExit, RunningTerminal } from '@mini-harness/process/api';
import type { ShellDialect } from '../shared/dialects.ts';
import type { TerminalGrantSource } from './approval.ts';
import { TerminalOutput } from './terminal-output.ts';

type State = { status: 'running' } | { status: 'exited'; exit: ProcessExit } | { status: 'closing' };

export interface TerminalCallbacks {
  filesChanged(): void;
  released(terminal: Terminal): void;
  failed(terminal: Terminal, error: unknown): void;
}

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
    readonly grantSource: TerminalGrantSource,
    private readonly child: RunningTerminal,
    limit: number,
    private readonly callbacks: TerminalCallbacks,
  ) {
    // Process decides whether the program that requested a reply is still accepting input.
    this.output = new TerminalOutput(child.size, limit, (data) => {
      try {
        child.write(data);
      } catch (error) {
        callbacks.failed(this, error);
      }
    });
    this.providerReleased = () => callbacks.released(this);
    child.signal.addEventListener('abort', this.providerReleased, { once: true });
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
      await this.drained;
      await this.child.finished;
    } finally {
      this.output.dispose();
    }
  }

  private async settle() {
    const [process] = await Promise.allSettled([
      this.child.finished.catch((error) => {
        if (this.status !== 'closing') this.callbacks.released(this);
        throw error;
      }),
      this.consume().catch((error) => this.callbacks.failed(this, error)),
    ]);
    if (this.status === 'running' && process.status === 'fulfilled')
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
