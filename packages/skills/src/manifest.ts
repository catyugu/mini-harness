import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from './server/setup.ts';

/** One metadata definition for the host, settings, and browser loader. */
export const metadata: PluginInfo = {
  title: 'Skills',
  description: 'Discover Agent Skills from home and the workspace.',
  icon: 'skills',
};

const plugin: Plugin.Object = {
  inject: ['harnessState', 'harnessSessions', 'harnessTools', 'harnessPrompt'],
  provide: ['harnessSkills'],
  apply: setup,
};

export default plugin;
