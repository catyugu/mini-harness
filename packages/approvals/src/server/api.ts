import type { Approval, ApprovalChoice, ApprovalGrant } from '../shared/request.ts';
export type { ApprovalChoice, ApprovalGrant } from '../shared/request.ts';

export class ApprovalDenied extends Error {}

export interface ApprovalPrompt {
  title: string;
  message: string;
  /** Decisions offered to the user; session grants are interpreted by the caller. */
  choices: readonly ApprovalChoice[];
  /** Time to wait for a decision, in milliseconds. Defaults to five minutes. */
  timeoutMs?: number;
  /** Allow the user to release this request by explicitly selecting Full access. */
  followFullAccess?: boolean;
  /** Identify an operation for repeated denials in the supplied execution scope. */
  context?: string;
}

export interface ApprovalRequests {
  request(
    id: string,
    prompt: ApprovalPrompt,
    signal?: AbortSignal,
    executionScope?: object,
  ): Promise<ApprovalGrant>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessApprovalRequests: ApprovalRequests;
  }
}

export interface ApprovalPort {
  readonly events: EventTarget;
  has(id: string): boolean;
  list(): Approval[];
  decide(id: string, choice: ApprovalChoice): void;
  approveSession(id: string): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessApprovals: ApprovalPort;
  }
}
