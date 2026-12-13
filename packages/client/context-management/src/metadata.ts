import { contextEndpoints } from '@mini-harness/context-management';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-context-management/client',
  },
  clientEndpoints: Object.values(contextEndpoints),
};

export function apply() {}
