import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/conversation/frontend/web': './src/browser/conversation/setup.tsx',
    '@catyugu/mini-harness/conversation/frontend/web/services': './src/browser/services.ts',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
