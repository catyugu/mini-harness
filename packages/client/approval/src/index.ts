import type { ApprovalChoice, ApprovalMode, PendingApproval } from '@mini-harness/approval';
import type { ResourceProvider, Observable } from '@mini-harness/ui-runtime';
import { setup } from './browser/setup.tsx';

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniConfig', 'miniComposer', 'locale'],
  provide: ['miniApprovals'],
  apply: setup,
};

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

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniApprovals: ApprovalsData;
  }
}
