export const approvalChoices = ['deny', 'session', 'once'] as const;
export type ApprovalChoice = (typeof approvalChoices)[number];

export interface ShellApproval {
  id: string;
  sessionId: string;
  cwd: string;
  kind: 'command' | 'terminal';
  interpreter: string;
  command: string;
  reason: string;
}
