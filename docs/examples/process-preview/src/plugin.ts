import { PassThrough, Readable } from 'node:stream';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ProcessPort } from '@catyugu/mini-harness/process';

export const provide = ['harnessProcess'];
export function apply(ctx: Context) {
  const process: ProcessPort = {
    start({ file, args = [], cwd }, signal) {
      signal?.throwIfAborted();
      return {
        stdin: new PassThrough(),
        stdout: Readable.from([Buffer.from('[' + cwd + '] ' + [file, ...args].join(' '))]),
        stderr: Readable.from([]),
        finished: Promise.resolve({ code: 0, signal: null }),
        outputComplete: Promise.resolve(true),
        waitForExit: (observer) => Promise.resolve(!observer?.aborted),
      };
    },
  };
  ctx.provide('harnessProcess', process);
}
