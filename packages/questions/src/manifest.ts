import { Type } from 'typebox';
import type { Plugin } from 'mini-harness/cordis';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { waitSeconds } from './shared/questions.ts';
import { setupQuestions } from './server/questions.ts';

export const metadata = {
  publicConfig: ['waitSeconds'],
};

export default {
  Config: defineConfig(
    Type.Object({ waitSeconds: Type.Integer(waitSeconds) }, { additionalProperties: false }),
  ),
  inject: [
    'harnessSessions',
    'harnessConversationExecution',
    'harnessTools',
    'harnessRoutes',
    'harnessChanges',
  ],
  apply: setupQuestions,
} satisfies Plugin.Object;
