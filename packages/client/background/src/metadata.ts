import { backgroundEndpoints } from '@mini-harness/background';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-background/client',
  clientEndpoints: Object.values(backgroundEndpoints),
};

export function apply() {}
