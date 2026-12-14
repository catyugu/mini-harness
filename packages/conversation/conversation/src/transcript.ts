import {
  validateNativeMessage,
  type NativeAssistantMessage,
  type NativeUserMessage,
} from '@mini-harness/llm';
import { isThinkingLevel, type ResolvedModelOptions } from '@mini-harness/llm';
import { MessageOriginSchema, type MessageOrigin, type PreparedMessage } from '@mini-harness/input';
import { Check } from 'typebox/value';
import { recordIn, type SessionEntry, type StoredData } from '@mini-harness/sessions/log-api';
import { sha256Pattern } from '@mini-harness/platform/content-address';
import type { PluginRecord } from '@mini-harness/sessions';
import { validateToolExecutionFact, type ToolExecutionFact } from '@mini-harness/tools';
import type { SessionEventIdentity } from './session-events.ts';

export const transcriptNamespace = 'conversation/message';

interface UserMessageRecord {
  message: NativeUserMessage;
  runId: string;
  presentation: PreparedMessage;
  origin: MessageOrigin;
  messageId?: string;
  selection?: ResolvedModelOptions;
}

/** The existing durable JSON encoding; only the transcript/journal interprets these fields. */
export type StoredToolFact = Omit<ToolExecutionFact, 'details'> & {
  readonly role: 'toolResult';
  readonly displayDetails?: ToolExecutionFact['details'];
  readonly acknowledgedEvents?: readonly SessionEventIdentity[];
};

export function encodeToolFact(
  fact: ToolExecutionFact,
  acknowledgedEvents: readonly SessionEventIdentity[],
): StoredToolFact {
  validateToolExecutionFact(fact);
  const { details, ...result } = fact;
  return {
    role: 'toolResult',
    ...result,
    ...(details === undefined ? {} : { displayDetails: details }),
    ...(acknowledgedEvents.length ? { acknowledgedEvents } : {}),
  };
}

export function decodeToolFact({
  role: _,
  displayDetails,
  acknowledgedEvents: _events,
  ...fact
}: StoredToolFact): ToolExecutionFact {
  return { ...fact, ...(displayDetails === undefined ? {} : { details: displayDetails }) };
}

type MessageRecord =
  | UserMessageRecord
  | {
      message: NativeAssistantMessage | StoredToolFact;
      runId: string;
      presentation?: never;
      origin?: never;
      messageId?: never;
      selection?: never;
    };

export function isUserRecord(
  record: StoredData<MessageRecord> | undefined,
): record is StoredData<UserMessageRecord> {
  return record?.message.role === 'user';
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validate(data: unknown): asserts data is StoredData<MessageRecord> {
  if (!object(data) || !object(data.message)) throw new Error('Invalid transcript message');
  const { message, presentation, origin, messageId, selection, runId } = data;
  if (typeof runId !== 'string' || !runId) throw new Error('Invalid transcript run ID');
  if (message.role === 'toolResult') {
    validateToolExecutionFact(message);
    const events = message.acknowledgedEvents;
    if (
      events !== undefined &&
      (!Array.isArray(events) ||
        events.some(
          (event) => !event || typeof event.namespace !== 'string' || typeof event.key !== 'string',
        ))
    )
      throw new Error('Invalid tool event acknowledgement');
  } else validateNativeMessage(message);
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
        !sha256Pattern.test(item.id) ||
        typeof item.size !== 'number' ||
        !Number.isSafeInteger(item.size) ||
        item.size < 0,
    )
  )
    throw new Error('Invalid transcript input presentation');
  if (
    !Check(MessageOriginSchema, origin) ||
    (messageId !== undefined && (typeof messageId !== 'string' || !messageId))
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

const decoded = new WeakMap<SessionEntry, StoredData<MessageRecord>>();

export function transcriptMessage(entry: SessionEntry | undefined): StoredData<MessageRecord> | undefined {
  if (!entry) return;
  const cached = decoded.get(entry);
  if (cached) return cached;
  const record = recordIn(entry, transcriptNamespace);
  if (!record) return;
  const { data } = record;
  try {
    if (record.category) throw new Error('Transcript messages must belong to a branch');
    validate(data);
  } catch (error) {
    throw new Error('Invalid transcript entry ' + entry.id, { cause: error });
  }
  if (Object.isFrozen(entry)) decoded.set(entry, data);
  return data;
}

/** Build an append input. The log takes ownership of its immutable snapshot on commit. */
export function messageRecord(input: MessageRecord): PluginRecord<MessageRecord> {
  validate(input);
  return {
    type: 'plugin-record',
    namespace: transcriptNamespace,
    data: input,
    ...(input.presentation ? { attachments: input.presentation.attachments.map(({ id }) => id) } : {}),
  };
}
