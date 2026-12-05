import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';

export const metadata: PluginInfo = {
  title: 'Controls',
  description: 'Shared interface controls',
  browserStyles: [
    'packages/ui-primitives/src/browser/style.css',
    'packages/ui-primitives/src/browser/vendor/katex.min.css',
  ],
  browser: 'packages/ui-primitives/src/browser/setup.js',
};
