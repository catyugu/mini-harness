import type { Plugin } from 'mini-harness/cordis';
import { ToolRegistry } from './registry.ts';

const plugin: Plugin.Object = {
  provide: ['harnessTools'],
  apply(ctx) {
    ctx.provide('harnessTools', new ToolRegistry().service());
  },
};

export default plugin;
