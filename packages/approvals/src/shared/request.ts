export type ApprovalChoice = 'deny' | 'once' | 'session';
export type ApprovalGrant = Exclude<ApprovalChoice, 'deny'> | 'fullAccess';

export interface Approval {
  id: string;
  sessionId: string;
  runId?: string;
  plugin: string;
  title: string;
  message: string;
  createdAt: string;
  choices: readonly ApprovalChoice[];
}
