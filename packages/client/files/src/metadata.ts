import { fileEndpoints } from '@mini-harness/files';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-files/client',
  },
  clientEndpoints: Object.values(fileEndpoints),
};

export function apply() {}
