import { browserLibrary } from '@mini-harness/build';

export default browserLibrary(
  {
    '@catyugu/mini-harness/client-approval/frontend/web/ui-approval': './src/browser/setup.tsx',
    '@catyugu/mini-harness/client-approval/frontend/web/approval': './src/browser/configuration.tsx',
  },
  [/^@mini-harness\//, /^@catyugu\/mini-harness\//, /^react(?:-dom)?(?:\/|$)/],
);
