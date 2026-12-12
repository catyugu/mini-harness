import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

/** One metadata definition for the host, settings, and browser loader. */

const plugin: Plugin.Object = {
  inject: ['harnessFileAccess', 'harnessState', 'harnessSessions', 'harnessTools'],
  provide: ['harnessFiles'],
  apply: setup,
};

export default plugin;
