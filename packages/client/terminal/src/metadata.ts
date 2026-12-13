import { terminalEndpoints } from '@mini-harness/terminal';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-terminal/client',
  },
  clientEndpoints: Object.values(terminalEndpoints),
};

export function apply() {}
