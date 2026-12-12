import { Service, type Plugin } from '@catyugu/mini-harness/cordis';
import { ToolRegistry } from './registry.ts';

const plugin: Plugin.Object = {
  provide: ['harnessTools'],
  apply(ctx) {
    ctx.provide('harnessTools', Service.track(new ToolRegistry()));
  },
};

export default plugin;
