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
