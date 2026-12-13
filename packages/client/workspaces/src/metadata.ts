import { workspaceEndpoints } from '@mini-harness/workspaces';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-workspaces/client',
  clientEndpoints: Object.values(workspaceEndpoints),
};

export function apply() {}
