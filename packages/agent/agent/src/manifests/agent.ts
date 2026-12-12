import { ConfigSchema } from '../shared/config.ts';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { AgentLoop } from '../agent.ts';

const Config = defineConfig(ConfigSchema);

const plugin: Plugin.Object = {
  Config,
  provide: ['harnessAgent'],
  apply(ctx) {
    ctx.provide(
      'harnessAgent',
      new AgentLoop(() => (ctx.fiber.effectiveConfig as { maxTurns: number }).maxTurns),
    );
  },
};

export default plugin;
