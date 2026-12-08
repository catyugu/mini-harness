import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from 'mini-harness/cordis';
import { AgentLoop } from '../agent.ts';
import { Type, type Static } from 'typebox';
import { turnLimit } from '../shared/limits.ts';

const schema = Type.Object({ maxTurns: Type.Integer(turnLimit) }, { additionalProperties: false });
export type AgentConfig = Static<typeof schema>;
const Config = defineConfig(schema);

export const metadata = {
  publicConfig: ['maxTurns'],
};

const plugin: Plugin.Object = {
  Config,
  provide: ['harnessAgent'],
  apply(ctx) {
    ctx.provide(
      'harnessAgent',
      new AgentLoop(() => (ctx.fiber.effectiveConfig as AgentConfig).maxTurns),
    );
  },
};

export default plugin;
