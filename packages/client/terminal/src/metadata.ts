import { terminalEndpoints } from '@mini-harness/terminal';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-terminal/browser-manifest',
    entry: '@catyugu/mini-harness/client-terminal/frontend/web/ui-terminal',
  },
  clientEndpoints: Object.values(terminalEndpoints),
};

export function apply() {}
