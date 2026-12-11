/// <reference lib="es2024.promise" />
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import type { ProcessExit, RunningTerminal } from '@mini-harness/process/api';
import { Terminal, type TerminalCallbacks } from '../src/server/terminal.ts';
import { TerminalOutput } from '../src/server/terminal-output.ts';

/** A native terminal whose process and stream the test drives directly. */
class FakeTerminal implements RunningTerminal {
  readonly size = { cols: 100, rows: 30 };
  readonly signal = new AbortController().signal;
  readonly output = new Readable({ read() {} });
  readonly writes: string[] = [];
  private accepting = true;
  private readonly process = Promise.withResolvers<ProcessExit>();
  readonly finished = this.process.promise;

  write(input: string) {
    if (!this.accepting) return false;
    this.writes.push(input);
    return true;
  }

  terminate() {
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
    this.process.resolve(status);
  }

  /** Breaks the output stream, as a failed pipe read does. */
  breakOutput() {
    this.output.destroy(new Error('Output stream failed'));
  }

  fail(error: Error) {
    this.accepting = false;
    if (!this.output.destroyed) this.output.push(null);
    this.process.reject(error);
  }
}

function create() {
  const child = new FakeTerminal();
  const failures: unknown[] = [];
  const stalls: Terminal[] = [];
  const retired = Promise.withResolvers<void>();
  const callbacks: TerminalCallbacks = {
    filesChanged() {},
    released: (terminal) => retired.resolve(terminal.close()),
    stalled: (terminal) => stalls.push(terminal),
    failed(terminal, error) {
      failures.push(error);
      callbacks.released(terminal);
    },
  };
  const terminal = new Terminal('session', 'pwsh', 'E:\\psrl', 'explicit', child, 64000, callbacks);
  return {
    child,
    terminal,
    failures,
    stalls,
    retired: retired.promise,
    signal: new AbortController().signal,
  };
}

function failureFixture(t: TestContext) {
  const fixture = create();
  const dispose = t.mock.method(TerminalOutput.prototype, 'dispose');
  const read = assert.rejects(fixture.terminal.read(0, 10_000, fixture.signal), /Terminal is closed/);
  return { ...fixture, dispose, read };
}

test('a terminal stops answering protocol queries once its process exits', async () => {
  const { child, terminal, failures, stalls, signal } = create();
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
  await assert.rejects(terminal.read(snapshot.revision + 1, 0, signal), /Invalid terminal revision/);
  await assert.rejects(terminal.send('x', 0, signal), /no longer accepting input/);
  await terminal.close();
  assert.deepEqual(stalls, [], 'A reported exit reaches its bound');
});

test('a failed protocol reply retires the terminal if termination also fails', async (t) => {
  const { child, failures, retired, dispose, read } = failureFixture(t);
  const replyError = new Error('Unable to write protocol reply');
  const terminateError = new Error('Unable to terminate process');
  t.mock.method(child, 'write', () => {
    throw replyError;
  });
  t.mock.method(child, 'terminate', () => {
    child.fail(terminateError);
  });
  const close = assert.rejects(retired, terminateError);

  child.push('\x1b[6n');
  await read;
  assert.deepEqual(failures, [replyError]);
  await close;
  assert.equal(dispose.mock.callCount(), 1);
});

test('a terminal that cannot consume its output terminates the process and releases the screen', async (t) => {
  const { child, failures, retired, dispose, read } = failureFixture(t);
  const terminate = t.mock.method(child, 'terminate');
  child.breakOutput();
  await retired;
  await read;
  assert.equal(terminate.mock.callCount(), 1);
  assert.equal(failures.length, 1);
  assert.match(String(failures[0]), /Output stream failed/);
  assert.equal(dispose.mock.callCount(), 1);
});

test('a terminal that cannot release its process still releases the screen', async (t) => {
  const { child, failures, retired, dispose, read } = failureFixture(t);
  child.push('PS E:\\psrl> ');
  const error = new Error('Process release failed');
  const close = assert.rejects(retired, error);
  child.fail(error);
  await read;
  await close;
  assert.deepEqual(failures, []);
  assert.equal(dispose.mock.callCount(), 1);
});

test('a close stops waiting for a process that never exits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, terminal, stalls, failures } = create();
  const dispose = t.mock.method(TerminalOutput.prototype, 'dispose');
  // A hung PTY accepts the termination request and never reports its exit.
  t.mock.method(child, 'terminate', () => {});
  const closed = once(child.output, 'close');
  const closing = terminal.close();
  t.mock.timers.tick(5000);
  await closing;
  await terminal.drained;
  await closed;
  assert.equal(stalls.length, 1);
  assert.equal(child.output.destroyed, true);
  assert.deepEqual(failures, [], 'The deliberate destroy is not a failure');
  assert.equal(dispose.mock.callCount(), 1);
});
