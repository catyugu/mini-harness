import type { ToolContext, ToolResultInput } from '@mini-harness/tools/api';
import type { ApprovalGrant, ApprovalMode, PendingApproval } from './shared/approval.ts';

export interface ApprovalRequest {
  /** Provider-owned key identifying equivalent operations. */
  key: string;
  title: string;
  source: string;
  message: string;
}

export interface ApprovalService {
  getMode(sessionId: string): ApprovalMode;
  setMode(sessionId: string, mode: ApprovalMode): void;
  /** Start an admitted operation synchronously when its approval is granted. */
  request(
    sessionId: string,
    request: ApprovalRequest,
    context: Pick<ToolContext, 'signal' | 'denial'>,
    execute: (grant: ApprovalGrant) => ToolResultInput | Promise<ToolResultInput>,
  ): Promise<ToolResultInput>;
  list(): PendingApproval[];
  decide(id: string, choice: unknown): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessApprovals: ApprovalService;
  }
  interface Events {
    'approval/changed'(sessionId: string): void;
    'approval/mode-changed'(sessionId: string, mode: ApprovalMode): void;
  }
}
