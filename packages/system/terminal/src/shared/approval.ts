export const approvalChoices = ['deny', 'session', 'once'] as const;
export type ApprovalChoice = (typeof approvalChoices)[number];

export interface ShellApproval {
  kind: 'command' | 'terminal';
  id: string;
  sessionId: string;
  cwd: string;
  title: string;
  interpreter: string;
  message: string;
  choices: readonly ApprovalChoice[];
}
