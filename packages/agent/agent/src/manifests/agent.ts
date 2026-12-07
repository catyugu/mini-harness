import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { AgentLoop } from '../agent.ts';
import { Type } from 'typebox';
import { turnLimit } from '../shared/limits.ts';

const Config = defineConfig(
  Type.Object(
    {
      maxTurns: Type.Integer(turnLimit),
    },
    { additionalProperties: false },
  ),
);

export const metadata: PluginInfo = {
  publicConfig: ['maxTurns'],
  title: 'Agent',
  description: 'Model and tool execution loop',
};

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
