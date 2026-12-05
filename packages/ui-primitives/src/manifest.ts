import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';

export const metadata: PluginInfo = {
  title: 'Controls',
  description: 'Shared interface controls',
  browserDirectory: 'packages/ui-primitives/src/browser',
  browserStyles: [
    'packages/ui-primitives/src/browser/style.css',
    'packages/ui-primitives/src/browser/vendor/katex.min.css',
  ],
  browser: 'packages/ui-primitives/src/browser/setup.js',
};
