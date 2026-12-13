import { permissionEndpoints } from '@mini-harness/tool-policy';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-tool-policy/browser-manifest',
    entry: '@catyugu/mini-harness/client-tool-policy/frontend/web',
  },
  clientEndpoints: Object.values(permissionEndpoints),
};

export function apply() {}
