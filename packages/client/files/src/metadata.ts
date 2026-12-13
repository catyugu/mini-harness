import { fileEndpoints } from '@mini-harness/files';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-files/browser-manifest',
    entry: '@catyugu/mini-harness/client-files/frontend/web',
  },
  clientEndpoints: Object.values(fileEndpoints),
};

export function apply() {}
