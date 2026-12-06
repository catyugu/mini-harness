import { PassThrough, Readable } from 'node:stream';
import type { Context } from 'mini-harness/cordis';
import type { ProcessPort } from 'mini-harness/process';

export const provide = ['harnessProcess'];
export function apply(ctx: Context) {
  const process: ProcessPort = {
    checkTerminal() {
      throw new Error('This provider only previews ordinary processes');
    },
    startTerminal() {
      throw new Error('This provider only previews ordinary processes');
    },
    start({ file, args = [], cwd }, signal) {
      signal?.throwIfAborted();
      return {
        stdin: new PassThrough(),
        stdout: Readable.from([Buffer.from('[' + cwd + '] ' + [file, ...args].join(' '))]),
        stderr: Readable.from([]),
        finished: Promise.resolve({ code: 0, signal: null }),
      };
    },
  };
  ctx.provide('harnessProcess', process);
}
