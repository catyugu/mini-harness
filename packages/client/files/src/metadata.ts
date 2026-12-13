import { fileEndpoints } from '@mini-harness/files';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-files/client',
  clientEndpoints: Object.values(fileEndpoints),
};

export function apply() {}
