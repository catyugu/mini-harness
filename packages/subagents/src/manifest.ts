import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';
import { Type, type Static } from 'typebox';
import { childLimits } from './shared/limits.ts';

/** One self-contained plugin schema. Changes to child limits are safe during active runs. */
const schema = Type.Object(
    {
      maxDepth: Type.Integer(childLimits.maxDepth),
      maxParallel: Type.Integer(childLimits.maxParallel),
      model: Type.Union(
        [
          Type.Null(),
          Type.Object(
            {
              provider: Type.String({ minLength: 1, maxLength: 160 }),
              id: Type.String({ minLength: 1, maxLength: 160 }),
            },
            { additionalProperties: false },
          ),
        ],
        { default: null },
      ),
    },
    { additionalProperties: false },
);

export type SubagentPolicy = Static<typeof schema>;
const Config = defineConfig(schema);

export const metadata = {
  publicConfig: ['maxDepth', 'maxParallel', 'model'],
};

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessTools', 'harnessSessions', 'harnessModels', 'harnessConversationExecution'],
  apply: setup,
};

export default plugin;
