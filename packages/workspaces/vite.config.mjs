import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/workspaces/frontend/web': './src/browser/setup.ts',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
