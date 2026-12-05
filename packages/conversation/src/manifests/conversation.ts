import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { Plugin } from 'mini-harness/cordis';
import { setup } from '../server/setup.ts';
import { Type } from 'typebox';
import { defaultMessageMode, messageModes } from '@mini-harness/runs/queue';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';

export const sendingModeConfig = defineConfig(
  Type.Object(
    {
      messageMode: Type.Union(
        messageModes.map((mode) => Type.Literal(mode)),
        { default: defaultMessageMode },
      ),
    },
    { additionalProperties: false },
  ),
);

export const metadata: PluginInfo = {
  title: 'Conversation',
  description: 'Conversation interface',

  browserStyles: ['packages/conversation/src/browser/conversation/style.css'],
  browser: 'packages/conversation/src/browser/conversation/setup.js',
};

export const stateMetadata: PluginInfo = {
  title: 'Conversation state',
  description: 'Selection and run projection',
  browser: 'packages/conversation/src/browser/conversation/state-setup.js',
};

export const state: Plugin.Object = {
  inject: [
    'harnessChanges',
    'harnessSessions',
    'harnessRuns',
    'harnessConversationExecution',
    'harnessRoutes',
  ],
  apply: setup,
};

export const renderersMetadata: PluginInfo = {
  title: 'Message renderers',
  description: 'Conversation message and record contributions',
  browser: 'packages/conversation/src/browser/conversation/message-extensions.js',
};

export const composerMetadata: PluginInfo = {
  title: 'Composer',
  description: 'Conversation input and draft contributions',
  browser: 'packages/conversation/src/browser/conversation/composer-setup.js',
};

export const historyMetadata: PluginInfo = {
  title: 'History',
  description: 'Conversation messages and record contributions',
  browser: 'packages/conversation/src/browser/conversation/history-setup.js',
};

export const composerViewMetadata: PluginInfo = {
  title: 'Composer view',
  description: 'Default conversation editor and input controls',
  browser: 'packages/conversation/src/browser/conversation/composer-view.js',
};

export const sendingModeMetadata: PluginInfo = {
  title: 'Sending mode',
  description: 'Choose how input is delivered during a conversation run',
  browser: 'packages/conversation/src/browser/conversation/sending-mode.js',
};
