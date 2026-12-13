import { workspaceEndpoints } from '../index.ts';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/workspaces/browser-manifest',
    entry: '@catyugu/mini-harness/workspaces/frontend/web',
  },
  clientEndpoints: Object.values(workspaceEndpoints),
};

export function apply() {}
