import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProcessExit, ProcessPort } from './api.ts';
import { startProcess } from './executor.ts';
import { startTerminal } from './terminal.ts';

export const metadata: PluginInfo = {
  title: 'Process',
  description: 'Start subprocesses and native terminals with streaming output and cancellation',
};

const plugin: Plugin.Object = {
  provide: ['harnessProcess'],
  apply(ctx) {
    const owner = ctx.fiber.signal;
    function own<T extends { finished: Promise<ProcessExit> }>(child: T): T {
      const drained = child.finished.then(
        () => undefined,
        () => undefined,
      );
      // The effect is registered before returning the synchronous handle, even if
      // the Fiber stops before the next microtask.
      const release = ctx.effect(() => () => drained);
      void drained.then(release);
      return child;
    }
    const lifetime = (signal?: AbortSignal) => (signal ? AbortSignal.any([owner, signal]) : owner);
    const port: ProcessPort = {
      start(command, signal) {
        return own(startProcess(command, lifetime(signal)));
      },
      terminal: {
        startTerminal(command, signal) {
          return own(startTerminal(command, lifetime(signal)));
        },
      },
    };
    ctx.provide('harnessProcess', port);
  },
};

export default plugin;
