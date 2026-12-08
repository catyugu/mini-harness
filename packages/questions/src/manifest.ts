import { Type, type Static } from 'typebox';
import type { Plugin } from 'mini-harness/cordis';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { waitSeconds } from './shared/questions.ts';
import { setupQuestions } from './server/questions.ts';

const schema = Type.Object({ waitSeconds: Type.Integer(waitSeconds) }, { additionalProperties: false });
export type QuestionsConfig = Static<typeof schema>;

export const metadata = {
  publicConfig: ['waitSeconds'],
};

export default {
  Config: defineConfig(schema),
  inject: [
    'harnessSessions',
    'harnessConversationExecution',
    'harnessTools',
    'harnessRoutes',
    'harnessChanges',
  ],
  apply: setupQuestions,
} satisfies Plugin.Object;
