import { backgroundEndpoints } from '@mini-harness/background';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-background/client',
  },
  clientEndpoints: Object.values(backgroundEndpoints),
};

export function apply() {}
