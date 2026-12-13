import { contextEndpoints } from '@mini-harness/context-management';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-context-management/client',
  clientEndpoints: Object.values(contextEndpoints),
};

export function apply() {}
