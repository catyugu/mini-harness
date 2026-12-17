import type { ModelChoice, ModelSelection } from '@mini-harness/llm';
import { Type, type Static } from 'typebox';
export const MessageOriginSchema = Type.Object({
  source: Type.Enum(['user', 'agent', 'plugin', 'task']),
  label: Type.Optional(Type.String()),
  senderSessionId: Type.Optional(Type.String()),
  taskId: Type.Optional(Type.String()),
  /** Correlate user input submitted by a plugin with its originating record. */
  contribution: Type.Optional(Type.Object({ plugin: Type.String(), key: Type.String() })),
});

export type MessageOrigin = Static<typeof MessageOriginSchema>;
export type InputSource = MessageOrigin['source'];

export interface PreparedMessage {
  readonly userText: string;
  readonly label?: string;
  readonly [key: string]: unknown;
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

declare module '@mini-harness/cordis' {
  interface Events {
    'conversation/input-delivered'(input: DeliveredInput): void | Promise<void>;
  }
}
/** Named, durable presentation metadata. Owned and interpreted by its contributor. */
export interface InputPart {
  key: string;
  data: unknown;
  text?: string;
  label?: string;
  imageCount?: number;
}
export function presentationParts({ userText: _text, label: _label, ...parts }: PreparedMessage) {
  return parts;
}
