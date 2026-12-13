import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/client-terminal/frontend/web/ui-terminal': './src/index.ts',
    '@catyugu/mini-harness/client-terminal/frontend/web/terminal': './src/browser/configuration.tsx',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
