import type { ApprovalMode } from '@mini-harness/approval/shared';

export const options: { value: ApprovalMode; label: string }[] = [
  { value: 'standard', label: 'Ask when needed' },
  { value: 'automatic', label: 'Auto-approve' },
];
