import type { Plugin } from 'mini-harness/cordis';
import { SessionRun } from './session-run.ts';

export const metadata = {
  title: 'Conversation execution',
  description: 'Compose agent turns, models and tools for conversation runs',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessRunExecution'],
  apply(ctx) {
    const run = new SessionRun(ctx.harnessSessions);
    ctx.provide('harnessRunExecution', {
      execute(scope, record, options) {
        return ctx.fiber.run((signal) => run.execute(scope, record, { ...options, signal }), options.signal);
      },
      checkImages(scope, record, input, count) {
        run.checkImages(scope, record, input, count);
      },
      beforeTask(id) {
        run.beforeTask(id);
      },
    });
  },
};

export default plugin;
