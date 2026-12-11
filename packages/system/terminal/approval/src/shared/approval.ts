import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

export const approvalChoices = ['deny', 'session', 'once'] as const;
export type ApprovalChoice = (typeof approvalChoices)[number];
export type ApprovalMode = 'standard' | 'automatic';
export interface ApprovalConfig {
  defaultMode: ApprovalMode;
  timeoutMs: number;
}

export type ApprovalGrant = 'explicit' | 'automatic';

export interface PendingApproval {
  id: string;
  sessionId: string;
  title: LocalizedText;
  source: string;
  message: string;
  /** Milliseconds the server still intends to wait, measured when the list was produced. */
  remainingMs: number;
}

export const approvalTimeout = { minimum: 1, maximum: 86400000, default: 30000 };
