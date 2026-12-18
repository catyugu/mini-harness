import type { Static } from 'typebox';
import type { MessageMode } from '@mini-harness/conversation-stream';
import type { SubmissionTarget } from '@mini-harness/conversation-stream/shared';
import type { ModelOptions } from '@mini-harness/llm';
import type { InputPart, MessageOrigin } from '@mini-harness/input/shared';

export interface InputTarget {
  readonly messageId: string;
  readonly workspaceId: string | null;
  readonly sessionId?: string;
  readonly sourceEntryId?: string;
  readonly client: string;
}
export interface RunSubmission extends ModelOptions {
  message: string;
  /** Admitted exactly once, after the idempotency check. */
  compose?: (messageId: string) => readonly InputPart[];
  /** Exact submitted content for replay comparison, before resolving transient references. */
  fingerprint?: string;
  mode?: MessageMode;
  origin?: MessageOrigin;
  messageId?: string;
  /** HTTP input requires a displayed history position or a live Run; native delivery may omit it. */
  target?: Static<typeof SubmissionTarget>;
}

/** Only user requests may reopen a failed delivery. Plugins submit follow-ups through send. */
export interface UserRetry extends ModelOptions {
  origin: { source: 'user' };
  message: string;
}

export interface RevisionTarget {
  sourceEntryId: string;
  expectedLeafId: string | null;
}

export type RevisionInput = Pick<RunSubmission, 'message' | 'compose' | 'messageId' | 'fingerprint'> &
  ModelOptions &
  RevisionTarget;

export interface BranchSelectionInput {
  leafId: string | null;
  expectedLeafId: string | null;
}

export type DraftSubmission = Omit<RunSubmission, 'target' | 'compose' | 'fingerprint'> & {
  references?: Record<string, string>;
};

declare module '@mini-harness/cordis' {
  interface Events {
    /** Resolve a named, bounded reference in the authenticated submission, not on replay. */
    'conversation/compose'(key: string, reference: string, target: InputTarget): InputPart | undefined;
  }
}
