import type { ApprovalChoice, ApprovalMode, PendingApproval } from './index.ts';
import type { ResourceProvider, Observable } from '@mini-harness/ui-runtime';

export interface ApprovalModeModel {
  source: ResourceProvider<string, ApprovalMode>['source'];
  draft: Observable<ApprovalMode>;
  set(sessionId: string | undefined, mode: ApprovalMode): Promise<void>;
}

/** A pending approval with its snapshot duration replaced by a local monotonic deadline. */
export type ApprovalView = Omit<PendingApproval, 'remainingMs'> & { deadline: number };

export interface ApprovalsData {
  getSnapshot(): readonly ApprovalView[];
  mode: ApprovalModeModel;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  decide(id: string, choice: ApprovalChoice): Promise<void>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniApprovals: ApprovalsData;
  }
}

export const approvalModeLabels = {
  standard: { en: 'Ask when needed', zh: '需要时询问' },
  automatic: { en: 'Full trust', zh: '完全信任' },
} satisfies Record<ApprovalMode, { en: string; zh: string }>;
