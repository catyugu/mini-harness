import { workspaceEndpoints } from '@mini-harness/workspaces';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-workspaces/client',
  },
  clientEndpoints: Object.values(workspaceEndpoints),
};

export function apply() {}
