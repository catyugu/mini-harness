import type { Plugin } from 'mini-harness/cordis';
import { executeSession } from './session-run.ts';

export const metadata = {
  title: 'Agent execution strategy',
  description: 'Compose agent turns, models and tools for conversation runs',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessRunExecution'],
  apply(ctx) {
    ctx.provide('harnessRunExecution', {
      execute(scope, record, options) {
        return ctx.fiber.run(
          (signal) => executeSession(ctx.harnessSessions, scope, record, { ...options, signal }),
          options.signal,
        );
      },
    });
  },
};

export default plugin;
