import { backgroundEndpoints } from '@mini-harness/background';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-background/browser-manifest',
    entry: '@catyugu/mini-harness/client-background/frontend/web',
  },
  clientEndpoints: Object.values(backgroundEndpoints),
};

export function apply() {}
