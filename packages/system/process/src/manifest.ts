import type { Plugin } from 'mini-harness/cordis';
import type { ProcessPort } from './api.ts';
import { startProcess } from './executor.ts';
import { startTerminal } from './terminal.ts';

const plugin: Plugin.Object = {
  provide: ['harnessProcess'],
  apply(ctx) {
    const owner = ctx.fiber.signal;
    function own(...pending: Promise<unknown>[]) {
      const drained = Promise.allSettled(pending).then(() => {});
      // Register before returning the handle so unload also drains immediate starts.
      const release = ctx.effect(() => () => drained);
      void drained.then(release);
    }
    const lifetime = (signal?: AbortSignal) => (signal ? AbortSignal.any([owner, signal]) : owner);
    const port: ProcessPort = {
      start(command, signal) {
        const child = startProcess(command, lifetime(signal));
        own(child.finished);
        return child;
      },
      startTerminal(command, signal) {
        const { terminal, released, abandoned } = startTerminal(command, lifetime(signal), (message) =>
          ctx.logger.warn('%s', message),
        );
        // A PTY that never reports exit must not hold provider unload open.
        own(Promise.race([Promise.allSettled([terminal.finished, released]), abandoned]));
        return terminal;
      },
    };
    ctx.provide('harnessProcess', port);
  },
};

export default plugin;
