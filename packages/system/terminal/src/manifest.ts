import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { Type } from 'typebox';
import { setup } from './server/setup.ts';
import { defaultShell, shellIds } from './shared/dialects.ts';
import { shellLimits } from './shared/limits.ts';

const Config = defineConfig({
  ...Type.Object(
    {
      shell: Type.Enum([defaultShell, ...shellIds], { type: 'string', default: defaultShell }),
      executables: Type.Optional(
        Type.Partial(
          Type.Object(Object.fromEntries(shellIds.map((id) => [id, Type.String({ minLength: 1 })]))),
        ),
      ),
      timeoutMs: Type.Integer(shellLimits.timeoutMs),
      approvalTimeoutMs: Type.Integer(shellLimits.approvalTimeoutMs),
      maxOutputBytes: Type.Integer(shellLimits.maxOutputBytes),
    },
    { additionalProperties: false },
  ),
});

export const metadata: PluginInfo = {
  publicConfig: ['shell', 'executables', 'timeoutMs', 'approvalTimeoutMs', 'maxOutputBytes'],
  title: 'Terminal',
  description: 'Run commands and persistent interactive terminals with the host user’s permissions.',
  icon: 'terminal',
};

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessProcess', 'harnessTools', 'harnessProfileScopes'],
  provide: ['harnessTerminal'],
  apply: setup,
};

export default plugin;
