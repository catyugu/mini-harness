import { ConfigSchema } from './shared/config.ts';
import type { Plugin } from 'mini-harness/cordis';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { setupQuestions } from './server/questions.ts';

export default {
  Config: defineConfig(ConfigSchema),
  inject: [
    'harnessSessions',
    'harnessConversationExecution',
    'harnessTools',
    'harnessRoutes',
    'harnessChanges',
  ],
  apply: setupQuestions,
} satisfies Plugin.Object;
