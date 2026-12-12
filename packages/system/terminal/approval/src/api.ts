import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { ToolContext } from '@mini-harness/tools/api';
import type { ApprovalGrant, ApprovalMode, PendingApproval } from './shared/approval.ts';

export interface ApprovalRequest {
  /** Provider-owned key identifying equivalent operations. */
  key: string;
  title: LocalizedText;
  source: string;
  message: string;
}

export interface ApprovalService {
  getMode(sessionId: string): ApprovalMode;
  setMode(sessionId: string, mode: ApprovalMode): void;
  /** Start an admitted operation synchronously when its approval is granted. */
  request<T>(
    sessionId: string,
    request: ApprovalRequest,
    context: Pick<ToolContext, 'signal' | 'assertAllowed'>,
    execute: (grant: ApprovalGrant) => T,
  ): Promise<T>;
  list(): PendingApproval[];
  decide(id: string, choice: unknown): void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessApprovals: ApprovalService;
  }
  interface Events {
    'approval/changed'(sessionId: string): void;
    'approval/mode-changed'(sessionId: string, mode: ApprovalMode): void;
  }
}
