import {
  isTextImageContent,
  validateNativeMessage,
  type NativeAssistantMessage,
  type NativeMessage,
  type NativeToolMessage,
  type NativeUserMessage,
} from '@mini-harness/llm/api';
import { isThinkingLevel, type ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import { recordIn, type SessionEntry } from '@mini-harness/sessions/log-api';
import type { PluginRecord } from '@mini-harness/sessions/records';

const namespace = 'conversation/message';

interface UserMessageRecord {
  message: NativeUserMessage;
  presentation: PreparedMessage;
  origin: MessageOrigin;
  inboxId?: string;
  selection?: ResolvedModelOptions;
}

type MessageRecord = { runId?: string } & (
  | UserMessageRecord
  | {
      message: NativeAssistantMessage | NativeToolMessage;
      presentation?: never;
      origin?: never;
      inboxId?: never;
      selection?: never;
    }
);

export function isUserRecord(record: MessageRecord | undefined): record is UserMessageRecord {
  return record?.message.role === 'user';
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validate(data: unknown): asserts data is MessageRecord {
  if (!object(data) || !object(data.message)) throw new Error('Invalid transcript message');
  const { message, presentation, origin, inboxId, selection, runId } = data;
  if (runId !== undefined && (typeof runId !== 'string' || !runId))
    throw new Error('Invalid transcript run ID');
  validateNativeMessage(message as unknown as NativeMessage);
  if (message.role !== 'user') {
    if (
      presentation !== undefined ||
      origin !== undefined ||
      inboxId !== undefined ||
      selection !== undefined
    )
      throw new Error('Non-user message carries user input metadata');
    return;
  }
  if (
    !object(presentation) ||
    typeof presentation.userText !== 'string' ||
    !Array.isArray(presentation.attachments) ||
    presentation.attachments.some(
      (item: unknown) =>
        !object(item) ||
        typeof item.name !== 'string' ||
        typeof item.mimeType !== 'string' ||
        (item.id !== undefined && (typeof item.id !== 'string' || !/^[a-f0-9]{64}$/i.test(item.id))) ||
        (item.size !== undefined &&
          (typeof item.size !== 'number' || !Number.isSafeInteger(item.size) || item.size < 0)),
    ) ||
    (presentation.images !== undefined &&
      (!isTextImageContent(presentation.images) || presentation.images.some((part) => part.type !== 'image')))
  )
    throw new Error('Invalid transcript input presentation');
  if (
    !object(origin) ||
    !['user', 'plugin', 'agent', 'task'].some((source) => source === origin.source) ||
    [origin.label, origin.senderSessionId, origin.taskId].some(
      (value) => value !== undefined && typeof value !== 'string',
    ) ||
    (inboxId !== undefined && (typeof inboxId !== 'string' || !inboxId))
  )
    throw new Error('Invalid transcript input origin');
  if (
    selection !== undefined &&
    (!object(selection) ||
      !object(selection.model) ||
      typeof selection.model.provider !== 'string' ||
      !selection.model.provider ||
      typeof selection.model.id !== 'string' ||
      !selection.model.id ||
      (selection.thinkingLevel !== undefined && !isThinkingLevel(selection.thinkingLevel)))
  )
    throw new Error('Invalid transcript model selection');
}

export class InvalidTranscript extends Error {}

const decoded = new WeakMap<SessionEntry, MessageRecord>();

export function transcriptMessage(entry: SessionEntry | undefined): MessageRecord | undefined {
  if (!entry) return;
  const cached = decoded.get(entry);
  if (cached) return cached;
  const record = recordIn(entry, namespace);
  if (!record) return;
  const { data } = record;
  try {
    if (record.scope) throw new Error('Transcript messages must belong to a branch');
    validate(data);
  } catch (error) {
    throw new InvalidTranscript('Invalid transcript entry ' + entry.id, { cause: error });
  }
  if (Object.isFrozen(entry)) decoded.set(entry, data);
  return data;
}

export function messageRecord(input: MessageRecord): PluginRecord<MessageRecord> {
  const data: unknown = JSON.parse(JSON.stringify(input));
  validate(data);
  return {
    type: 'plugin-record',
    namespace,
    data,
    attachments: data.presentation?.attachments.flatMap(({ id }) => id ?? []),
  };
}
