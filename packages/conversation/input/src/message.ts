import type { ImagePart, ModelChoice, ModelSelection } from '@mini-harness/llm/vocabulary';

/** Browser-safe attachment and image input contract. */
export interface Attachment {
  name: string;
  mimeType: string;
  data: string;
}
export interface StoredAttachment {
  readonly name: string;
  readonly mimeType: string;
  /** SHA-256 content identity of the original upload. */
  readonly id: string;
  /** Original size in bytes. */
  readonly size: number;
}
export interface PreparedMessage {
  readonly userText: string;
  readonly attachments: readonly StoredAttachment[];
  /** Original uploaded images in attachment order when preparation changed the model-visible images. */
  readonly images?: readonly ImagePart[];
}

export type InputSource = 'user' | 'agent' | 'plugin' | 'task';

export interface MessageOrigin {
  source: InputSource;
  label?: string;
  senderSessionId?: string;
  taskId?: string;
  /** Correlate user input submitted by a plugin with its originating record. */
  contribution?: { plugin: string; key: string };
}

/** An input successfully committed to conversation history. */
export interface AcceptedInput {
  sessionId: string;
  inputEntryId: string;
  source: InputSource;
  requestedModel?: ModelSelection;
  model?: ModelChoice;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'runs/input-accepted'(input: AcceptedInput): void | Promise<void>;
  }
}
