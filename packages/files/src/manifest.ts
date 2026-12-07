import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from './server/setup.ts';

/** One metadata definition for the host, settings, and browser loader. */
export const metadata: PluginInfo = {
  title: 'Workspace files',
  description: 'Read, search and edit files within the workspace.',
  icon: 'files',
};

const plugin: Plugin.Object = {
  inject: ['harnessFileAccess', 'harnessState', 'harnessSessions', 'harnessTools'],
  provide: ['harnessFiles'],
  apply: setup,
};

export default plugin;
