import {
  isTextImageContent,
  normalizeNativeMessage,
  validateNativeMessage,
  type NativeAssistantMessage,
  type NativeMessage,
  type NativeToolMessage,
  type NativeUserMessage,
} from '@mini-harness/llm/api';
import { isThinkingLevel, type ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import { recordIn, type SessionEntry, type StoredData } from '@mini-harness/sessions/log-api';
import { attachmentIdPattern } from '@mini-harness/sessions/persistence';
import type { PluginRecord } from '@mini-harness/sessions/records';

export const transcriptNamespace = 'conversation/message';

type UserMessageRecord = {
  message: NativeUserMessage;
  runId: string;
  presentation: PreparedMessage;
  origin: MessageOrigin;
  messageId: string | undefined;
  selection: ResolvedModelOptions | undefined;
};

type MessageRecord =
  | UserMessageRecord
  | {
      message: NativeAssistantMessage | NativeToolMessage;
      runId: string;
      presentation?: never;
      origin?: never;
      messageId?: never;
      selection?: never;
    };

export function isUserRecord(record?: StoredData<MessageRecord>): record is StoredData<UserMessageRecord> {
  return record?.message.role === 'user';
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isInputOrigin(origin: unknown): origin is MessageOrigin {
  return (
    object(origin) &&
    ['user', 'plugin', 'agent', 'task'].some((source) => source === origin.source) &&
    (origin.contribution === undefined ||
      (object(origin.contribution) &&
        typeof origin.contribution.plugin === 'string' &&
        typeof origin.contribution.key === 'string')) &&
    [origin.label, origin.senderSessionId, origin.taskId].every(
      (value) => value === undefined || typeof value === 'string',
    )
  );
}

function validate(data: unknown): asserts data is StoredData<MessageRecord> {
  if (!object(data) || !object(data.message)) throw new Error('Invalid transcript message');
  const { message, presentation, origin, messageId, selection, runId } = data;
  if (typeof runId !== 'string' || !runId) throw new Error('Invalid transcript run ID');
  validateNativeMessage(message as unknown as NativeMessage);
  if (message.role !== 'user') {
    if (
      presentation !== undefined ||
      origin !== undefined ||
      messageId !== undefined ||
      selection !== undefined
    )
      throw new Error('Non-user message carries user input metadata');
    return;
  }
  if (
    !object(presentation) ||
    typeof presentation.userText !== 'string' ||
    !Array.isArray(presentation.attachments) ||
    Array.from(presentation.attachments).some(
      (item: unknown) =>
        !object(item) ||
        typeof item.name !== 'string' ||
        typeof item.mimeType !== 'string' ||
        typeof item.id !== 'string' ||
        !attachmentIdPattern.test(item.id) ||
        typeof item.size !== 'number' ||
        !Number.isSafeInteger(item.size) ||
        item.size < 0,
    ) ||
    (presentation.images !== undefined &&
      (!isTextImageContent(presentation.images) || presentation.images.some((part) => part.type !== 'image')))
  )
    throw new Error('Invalid transcript input presentation');
  if (!isInputOrigin(origin) || (messageId !== undefined && (typeof messageId !== 'string' || !messageId)))
    throw new Error('Invalid transcript input origin');
  if (
    selection !== undefined &&
    (!object(selection) ||
      !object(selection.model) ||
      typeof selection.model.provider !== 'string' ||
      !selection.model.provider ||
      typeof selection.model.id !== 'string' ||
      !selection.model.id ||
      (selection.thinkingLevel !== null && !isThinkingLevel(selection.thinkingLevel)))
  )
    throw new Error('Invalid transcript model selection');
}

export class InvalidTranscript extends Error {}

const decoded = new WeakMap<SessionEntry, StoredData<MessageRecord>>();

export function transcriptMessage(entry?: SessionEntry): StoredData<MessageRecord> | undefined {
  if (!entry) return;
  const cached = decoded.get(entry);
  if (cached) return cached;
  const record = recordIn(transcriptNamespace, entry);
  if (!record) return;
  const { data } = record;
  try {
    if (record.category) throw new Error('Transcript messages must belong to a branch');
    validate(data);
  } catch (error) {
    throw new InvalidTranscript('Invalid transcript entry ' + entry.id, { cause: error });
  }
  const value = isUserRecord(data)
    ? Object.freeze({ ...data, messageId: data.messageId, selection: data.selection })
    : Object.freeze({ ...data, message: normalizeNativeMessage(data.message) });
  if (Object.isFrozen(entry)) decoded.set(entry, value);
  return value;
}

/** Build an append input. The log takes ownership of its immutable snapshot on commit. */
export function messageRecord(input: MessageRecord): PluginRecord<MessageRecord> {
  validate(input);
  return {
    type: 'plugin-record',
    namespace: transcriptNamespace,
    data: input,
    attachments: input.presentation?.attachments.map(({ id }) => id),
  };
}
