import { Service, type Plugin } from '@catyugu/mini-harness/cordis';
import { Prompt } from './prompt.ts';

const plugin: Plugin.Object = {
  provide: ['harnessPrompt'],
  apply(ctx) {
    ctx.provide('harnessPrompt', Service.track(new Prompt()));
  },
};

export default plugin;
