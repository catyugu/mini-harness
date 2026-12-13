import { approvalEndpoints } from '@mini-harness/approval';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-approval/client',
  clientEndpoints: Object.values(approvalEndpoints),
};

export function apply() {}
