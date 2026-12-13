import { terminalEndpoints } from '@mini-harness/terminal';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-app/manifest',
    entry: '@catyugu/mini-harness/client-terminal/frontend/web/ui-terminal',
  },
  clientEndpoints: Object.values(terminalEndpoints),
};

export function apply() {}
