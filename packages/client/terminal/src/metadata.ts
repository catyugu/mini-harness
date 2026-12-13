import { terminalEndpoints } from '@mini-harness/terminal';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-terminal/client',
  clientEndpoints: Object.values(terminalEndpoints),
};

export function apply() {}
