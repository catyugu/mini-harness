import {
  validateNativeMessage,
  ResolvedModelOptionsSchema,
  type ResolvedModelOptions,
  type NativeAssistantMessage,
  type NativeMessage,
  type NativeUserMessage,
  type ToolCallPart,
} from '@mini-harness/llm';
import { MessageOriginSchema, type MessageOrigin, type PreparedMessage } from '@mini-harness/input/shared';
import { Check } from 'typebox/value';
import {
  recordIn,
  type SessionEntry,
  type SessionLogReader,
  type StoredData,
} from '@mini-harness/session-log';
import type { PluginRecord } from '@mini-harness/session-log';
import { defineProjection } from '@mini-harness/session-projection';
import { deliveredToolResult } from '@mini-harness/tool-journal';
import { eventDelivery } from '@mini-harness/session-event-delivery';

export const transcriptNamespace = 'conversation/message';

interface UserMessageRecord {
  message: NativeUserMessage;
  runId: string;
  presentation: PreparedMessage;
  origin: MessageOrigin;
  messageId?: string;
  selection?: ResolvedModelOptions;
}

type MessageRecord =
  | UserMessageRecord
  | {
      message: NativeAssistantMessage;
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
  if (message.role === 'toolResult') throw new Error('Tool results belong to the tool journal');
  validateNativeMessage(message);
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
    (presentation.label !== undefined && typeof presentation.label !== 'string')
  )
    throw new Error('Invalid transcript input presentation');
  if (
    !Check(MessageOriginSchema, origin) ||
    (messageId !== undefined && (typeof messageId !== 'string' || !messageId))
  )
    throw new Error('Invalid transcript input origin');
  if (selection !== undefined && !Check(ResolvedModelOptionsSchema, selection))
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
  return { type: 'plugin-record', namespace: transcriptNamespace, data: input };
}

/** Last delivered selection on the chosen branch, independent of effective context edits. */
export const transcriptSelection = defineProjection({
  source: 'branch',
  initial: (): { selection?: ResolvedModelOptions } => ({}),
  apply(state, entry) {
    const selection = transcriptMessage(entry)?.selection ?? eventDelivery(entry)?.selection;
    if (selection) state.selection = selection;
  },
  view: (state) => state.selection,
});

const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);
const calls = defineProjection({
  source: 'branch',
  initial: () => new Map<string, Readonly<{ entry: SessionEntry; call: StoredData<ToolCallPart> }>>(),
  apply(state, entry) {
    const record = transcriptMessage(entry);
    if (record?.message.role !== 'assistant') return;
    for (const part of record.message.content) {
      if (part.type === 'toolCall')
        state.set(callKey(record.runId, part.id), Object.freeze({ entry, call: part }));
    }
  },
  view: (state) => state,
});

/** Selected-branch call metadata is shared by domain queries and presentation. */
export function toolCall(log: SessionLogReader, runId: string, callId: string, leafId = log.leafId) {
  return calls(log, leafId).get(callKey(runId, callId));
}

/** Read the message actually delivered to the model, without exposing its storage encoding. */
export function deliveredMessage(
  log: Pick<SessionLogReader, 'entry'>,
  entry: SessionEntry | undefined,
): { message: NativeMessage; runId: string } | undefined {
  const transcript = transcriptMessage(entry);
  if (transcript) return transcript;
  const delivery = deliveredToolResult(log, entry);
  if (delivery) return { message: delivery.message, runId: delivery.runId };
}

const firstInput = defineProjection({
  source: 'log',
  initial: () => ({ value: undefined as { id: string; text: string | undefined } | undefined }),
  apply(state, entry) {
    if (state.value) return;
    const input = transcriptMessage(entry);
    if (isUserRecord(input) && input.messageId && input.origin.source === 'user')
      state.value = {
        id: entry.id,
        text: input.presentation.userText || input.presentation.label,
      };
  },
  view: (state) => state.value,
});

/** Return text only when this entry owns the first user submission in the journal. */
export function firstInputText(log: SessionLogReader, entryId: string) {
  const first = firstInput(log);
  return first?.id === entryId ? first.text : undefined;
}
