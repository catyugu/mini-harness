import { permissionEndpoints } from '@mini-harness/tool-policy';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-tool-policy/client',
  clientEndpoints: Object.values(permissionEndpoints),
};

export function apply() {}
