import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

/** One metadata definition for the host, settings, and browser loader. */

const plugin: Plugin.Object = {
  inject: ['harnessState', 'harnessSessions', 'harnessTools', 'harnessPrompt'],
  provide: ['harnessSkills'],
  apply: setup,
};

export default plugin;
