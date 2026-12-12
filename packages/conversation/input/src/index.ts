import type { ModelChoice, ModelSelection } from '@mini-harness/llm/vocabulary';
import { Type, type Static } from 'typebox';
export const AttachmentSchema = Type.Object({
  name: Type.String(),
  mimeType: Type.String(),
  data: Type.String(),
});
export const StoredAttachmentSchema = Type.Object({
  name: Type.String(),
  mimeType: Type.String(),
  /** SHA-256 content identity of the original upload. */
  id: Type.String(),
  /** Original size in bytes. */
  size: Type.Number(),
});
export const MessageOriginSchema = Type.Object({
  source: Type.Enum(['user', 'agent', 'plugin', 'task']),
  label: Type.Optional(Type.String()),
  senderSessionId: Type.Optional(Type.String()),
  taskId: Type.Optional(Type.String()),
  /** Correlate user input submitted by a plugin with its originating record. */
  contribution: Type.Optional(Type.Object({ plugin: Type.String(), key: Type.String() })),
});

export type Attachment = Static<typeof AttachmentSchema>;
export type StoredAttachment = Readonly<Static<typeof StoredAttachmentSchema>>;
export type MessageOrigin = Static<typeof MessageOriginSchema>;
export type InputSource = MessageOrigin['source'];

export interface PreparedMessage {
  readonly userText: string;
  readonly attachments: readonly StoredAttachment[];
}

/** An input successfully committed to conversation history. */
export interface DeliveredInput {
  messageId: string;
  sessionId: string;
  inputEntryId: string;
  source: InputSource;
  requestedModel?: ModelSelection;
  model?: ModelChoice;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'conversation/input-delivered'(input: DeliveredInput): void | Promise<void>;
  }
}

export { attachmentLimits, imageMimeType, decodedSize } from './shared/attachment.ts';
