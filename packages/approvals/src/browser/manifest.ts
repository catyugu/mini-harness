import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';

export const metadata: PluginInfo = {
  title: 'Approval data',
  description: 'Conversation approval controls',
  browserStyles: ['packages/approvals/src/browser/style.css'],
  browser: 'packages/approvals/src/browser/setup.js',
};
