import { permissionEndpoints } from '@mini-harness/tool-policy';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-tool-policy/client',
  },
  clientEndpoints: Object.values(permissionEndpoints),
};

export function apply() {}
