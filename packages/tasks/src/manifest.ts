import { Service, type Plugin } from '@catyugu/mini-harness/cordis';
import { TaskRuntime } from './runtime.ts';

const plugin: Plugin.Object = {
  provide: ['harnessTasks'],
  apply(ctx) {
    const runtime = new TaskRuntime(ctx);
    ctx.provide('harnessTasks', Service.track(runtime));
    ctx.on('harness/seal', () => runtime.seal());
    ctx.on('harness/quiesce', () => runtime.stop());
    ctx.effect(() => () => runtime.stop());
  },
};

export default plugin;
