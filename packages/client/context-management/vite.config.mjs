import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/client-context-management/frontend/web/ui-context-management': './src/index.ts',
    '@catyugu/mini-harness/client-context-management/frontend/web/context-management':
      './src/browser/configuration.tsx',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
