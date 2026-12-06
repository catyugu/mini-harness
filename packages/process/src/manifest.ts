import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { ProcessExit, ProcessPort } from './api.ts';
import { startProcess } from './executor.ts';
import { loadPty, startTerminal } from './terminal.ts';

export const metadata: PluginInfo = {
  title: 'Process',
  description: 'Start subprocesses and native terminals with streaming output and cancellation',
};

const plugin: Plugin.Object = {
  provide: ['harnessProcess'],
  apply(ctx) {
    const owner = ctx.fiber.signal;
    const active = new Set<Promise<ProcessExit>>();
    function own<T extends { finished: Promise<ProcessExit> }>(child: T): T {
      const { finished } = child;
      active.add(finished);
      const forget = () => active.delete(finished);
      void finished.then(forget, forget);
      return child;
    }
    ctx.effect(() => async () => {
      await Promise.allSettled(active);
    });
    const port: ProcessPort = {
      checkTerminal() {
        loadPty();
      },
      start(command, signal) {
        return own(startProcess(command, signal ? AbortSignal.any([owner, signal]) : owner));
      },
      startTerminal(command, signal) {
        return own(startTerminal(command, signal ? AbortSignal.any([owner, signal]) : owner));
      },
    };
    ctx.provide('harnessProcess', port);
  },
};

export default plugin;
