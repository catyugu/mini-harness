import { approvalEndpoints } from '@mini-harness/approval';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-approval/client',
  },
  clientEndpoints: Object.values(approvalEndpoints),
};

export function apply() {}
