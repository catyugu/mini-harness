import { approvalEndpoints } from '@mini-harness/approval';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-app/manifest',
    entry: '@catyugu/mini-harness/client-approval/frontend/web/ui-approval',
  },
  clientEndpoints: Object.values(approvalEndpoints),
};

export function apply() {}
