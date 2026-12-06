import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { registerTerminalTools } from './server/terminal-tools.ts';

export const metadata: PluginInfo = {
  title: 'Persistent terminals',
  description:
    'Expose native interactive terminals to the agent. Requires Shell and the optional PTY dependency.',
  icon: 'terminal',
};

const plugin: Plugin.Object = {
  inject: [
    'harnessShell',
    'harnessProcess',
    'harnessTools',
    'harnessSessions',
    'harnessChanges',
    'harnessProfileScopes',
  ],
  apply: registerTerminalTools,
};

export default plugin;
