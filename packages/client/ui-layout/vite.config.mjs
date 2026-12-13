import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/ui-layout/frontend/web': './src/browser/setup.tsx',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
