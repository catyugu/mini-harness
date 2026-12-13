import { contextEndpoints } from '@mini-harness/context-management';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-context-management/browser-manifest',
    entry: '@catyugu/mini-harness/client-context-management/frontend/web/ui-context-management',
  },
  clientEndpoints: Object.values(contextEndpoints),
};

export function apply() {}
