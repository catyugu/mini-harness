import type { Plugin } from '@mini-harness/cordis';
import type { ProcessPort } from '@mini-harness/process';
import { startProcess } from './executor.ts';
import { startTerminal } from './terminal.ts';

export default {
  provide: ['harnessProcess'],
  apply(ctx) {
    const owner = ctx.fiber.signal;
    function own(pending: Promise<unknown>) {
      const drained = pending.then(
        () => {},
        () => {},
      );
      // Register before returning the handle so unload also drains immediate starts.
      const release = ctx.effect(() => () => drained);
      void drained.then(release);
    }
    const lifetime = (signal?: AbortSignal) => (signal ? AbortSignal.any([owner, signal]) : owner);
    const port: ProcessPort = {
      start(command, signal) {
        const { child, released } = startProcess(command, lifetime(signal), (message) =>
          ctx.logger.warn('%s', message),
        );
        own(released);
        return child;
      },
      startTerminal(command, signal) {
        const { terminal, abandoned } = startTerminal(command, lifetime(signal), (message) =>
          ctx.logger.warn('%s', message),
        );
        // An exit that never arrives must not hold provider unload open; a failed
        // termination rejects `finished` and releases the drain the same way.
        own(Promise.race([terminal.finished, abandoned]));
        return terminal;
      },
    };
    ctx.provide('harnessProcess', port);
  },
} satisfies Plugin.Object;
