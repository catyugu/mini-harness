import { randomUUID } from 'node:crypto';
import { DomainError } from '@mini-harness/operation-error';
import type { ProcessExit, RunningTerminal } from '@mini-harness/process';
import type { ShellDialect } from '@mini-harness/terminal/shared';
import type { ApprovalGrant } from '@mini-harness/approval';
import { TerminalOutput } from './terminal-output.ts';

export type TerminalAccess = ApprovalGrant | 'not-required';

type State = { status: 'running' } | { status: 'exited'; exit: ProcessExit } | { status: 'closing' };

export interface TerminalCallbacks {
  filesChanged(): void;
  released(terminal: Terminal): void;
  /** Called when closing gave up waiting for the process to report exit. */
  stalled(terminal: Terminal): void;
  failed(terminal: Terminal, error: unknown): void;
}

/** A PTY that never reports exit must not keep a closing terminal, and its process, alive. */
const closeTimeoutMs = 5000;

/** Resolves true when the work has not settled within the bound. */
async function timedOut(work: Promise<unknown>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), ms);
  });
  try {
    return await Promise.race([work.then(() => false), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export class Terminal {
  readonly id = randomUUID();
  /** Settles after the process stopped, or closing abandoned it, and its remaining output was parsed or discarded. */
  readonly drained: Promise<void>;
  private state: State = { status: 'running' };
  private readonly output: TerminalOutput;
  private readonly watchers = new Set<() => void>();
  private readonly providerReleased: () => void;
  private closed?: Promise<void>;
  private abandoned = false;
  private readonly abandonSignal = Promise.withResolvers<void>();

  constructor(
    readonly sessionId: string,
    readonly shell: ShellDialect,
    readonly cwd: string,
    readonly access: TerminalAccess,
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
      if (await timedOut(Promise.all([this.drained, this.child.finished]), closeTimeoutMs)) {
        this.callbacks.stalled(this);
        this.abandon();
      }
    } catch (error) {
      this.abandon();
      throw error;
    } finally {
      this.output.dispose();
    }
  }

  /** Stop draining after the process ignored termination, so a closed terminal releases its callbacks. */
  private abandon() {
    this.abandoned = true;
    this.abandonSignal.resolve();
    this.child.output.destroy();
  }

  private async settle() {
    const [result] = await Promise.allSettled([
      Promise.race([
        this.child.finished.catch((error) => {
          if (this.status !== 'closing') this.callbacks.released(this);
          throw error;
        }),
        this.abandonSignal.promise,
      ]),
      this.consume().catch((error) => this.callbacks.failed(this, error)),
    ]);
    // An abandoned drain has no exit status to record.
    if (this.status === 'running' && result.status === 'fulfilled' && result.value !== undefined)
      this.state = { status: 'exited', exit: result.value };
    this.notify();
    this.callbacks.filesChanged();
  }

  private async consume() {
    try {
      for await (const chunk of this.child.output) {
        // A closing terminal discards its screen, so remaining output is drained
        // rather than parsed.
        if (this.state.status === 'closing') continue;
        await this.output.append(String(chunk));
        this.notify();
        this.callbacks.filesChanged();
      }
    } catch (error) {
      // Closing destroys the stream it gave up draining, so its premature close is expected.
      if (!this.abandoned) throw error;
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
