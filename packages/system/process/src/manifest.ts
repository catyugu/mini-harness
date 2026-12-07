import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProcessPort } from './api.ts';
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
        const { terminal, released } = startTerminal(command, lifetime(signal));
        own(terminal.finished, released);
        return terminal;
      },
    };
    ctx.provide('harnessProcess', port);
  },
};

export default plugin;
