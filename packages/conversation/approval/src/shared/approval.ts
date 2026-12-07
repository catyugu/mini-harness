export const approvalChoices = ['deny', 'session', 'once'] as const;
export type ApprovalChoice = (typeof approvalChoices)[number];
export type ApprovalMode = 'standard' | 'automatic';
export type ApprovalGrant = 'explicit' | 'automatic';

export interface ApprovalRequest {
  /** Provider-owned key identifying equivalent operations. */
  key: string;
  title: string;
  source: string;
  message: string;
}

export interface PendingApproval extends ApprovalRequest {
  id: string;
  sessionId: string;
  choices: readonly ApprovalChoice[];
}

export const approvalTimeout = { minimum: 1, maximum: 86400000, default: 30000 };
