import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { ProcessExit, RunningTerminal } from '@mini-harness/process/api';
import { Terminal, type TerminalCallbacks } from '../src/server/terminal.ts';

/** A native terminal whose process and stream the test drives directly. */
class FakeTerminal implements RunningTerminal {
  readonly size = { cols: 100, rows: 30 };
  readonly signal = new AbortController().signal;
  readonly output = new Readable({ read() {} });
  readonly writes: string[] = [];
  terminated = false;
  private accepting = true;
  private succeed!: (status: ProcessExit) => void;
  private reject!: (error: Error) => void;
  private readonly process = new Promise<ProcessExit>((resolve, reject) => {
    this.succeed = resolve;
    this.reject = reject;
  });

  get finished() {
    return this.process;
  }

  write(input: string) {
    if (!this.accepting) return false;
    this.writes.push(input);
    return true;
  }

  terminate() {
    this.terminated = true;
    this.finish({ code: null, signal: 'SIGKILL' });
  }

  /** Delivers output the way the PTY does, without ending the process. */
  push(text: string) {
    this.output.push(text);
  }

  /** Ends the process, leaving the buffered output for the consumer to parse. */
  finish(status: ProcessExit = { code: 0, signal: null }) {
    this.accepting = false;
    if (!this.output.destroyed) this.output.push(null);
    this.succeed(status);
  }

  /** Breaks the output stream, as a failed pipe read does. */
  breakOutput() {
    this.output.destroy(new Error('Output stream failed'));
  }

  /** Fails to release the process resources after it exited. */
  breakRelease() {
    this.accepting = false;
    if (!this.output.destroyed) this.output.push(null);
    this.reject(new Error('Process release failed'));
  }
}

function create() {
  const child = new FakeTerminal();
  const failures: unknown[] = [];
  const callbacks: TerminalCallbacks = {
    filesChanged() {},
    released() {},
    failed: (error) => failures.push(error),
  };
  const terminal = new Terminal('session', 'pwsh', 'E:\\psrl', 'explicit', child, 64000, callbacks);
  return { child, terminal, failures, signal: new AbortController().signal };
}

test('a terminal stops answering protocol queries once its process exits', async () => {
  const { child, terminal, failures, signal } = create();
  // The last output asks for the cursor position, and the process exits before
  // the headless terminal parses it.
  child.push('\x1b[6n');
  child.finish();
  await terminal.drained;
  assert.deepEqual(child.writes, []);
  assert.deepEqual(failures, []);
  const snapshot = await terminal.read(undefined, 0, signal);
  assert.equal(snapshot.status, 'exited');
  assert.equal(snapshot.output, '');
  await assert.rejects(terminal.send('x', 0, signal), /no longer accepting input/);
  await terminal.close();
});

test('a terminal that cannot consume its output terminates the process and releases the screen', async () => {
  const { child, terminal, failures, signal } = create();
  child.breakOutput();
  await terminal.drained;
  assert.equal(child.terminated, true);
  assert.equal(failures.length, 1);
  assert.match(String(failures[0]), /Output stream failed/);
  await terminal.close();
  await assert.rejects(terminal.read(undefined, 0, signal), /Terminal is closed/);
});

test('a terminal that cannot release its process still releases the screen', async () => {
  const { child, terminal, failures, signal } = create();
  child.push('PS E:\\psrl> ');
  child.breakRelease();
  await terminal.drained;
  assert.equal(failures.length, 1);
  assert.match(String(failures[0]), /Process release failed/);
  const snapshot = await terminal.read(undefined, 0, signal);
  assert.equal(snapshot.status, 'exited');
  await terminal.close();
});
