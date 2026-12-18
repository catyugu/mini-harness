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
  type PluginRecord,
  defineProjection,
} from '@mini-harness/session-log';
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

type RunMessages = { inputEntryId: string | null; assistantEntryId?: string };
const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);

const transcriptBranch = defineProjection({
  source: 'branch',
  initial: () => ({
    selection: undefined as ResolvedModelOptions | undefined,
    messages: new Map<string, RunMessages>(),
    calls: new Map<string, Readonly<{ entry: SessionEntry; call: StoredData<ToolCallPart> }>>(),
  }),
  apply(state, entry) {
    const record = transcriptMessage(entry);
    const delivery = record ? undefined : eventDelivery(entry);
    const item = record ?? delivery;
    if (!item) return;
    if (item.selection) state.selection = item.selection;
    const previous = state.messages.get(item.runId) ?? { inputEntryId: null };
    if (record?.message.role === 'assistant') {
      previous.assistantEntryId = entry.id;
      for (const call of record.message.content)
        if (call.type === 'toolCall')
          state.calls.set(callKey(item.runId, call.id), Object.freeze({ entry, call }));
    } else {
      if (!delivery || previous.inputEntryId === null) previous.inputEntryId = entry.id;
      delete previous.assistantEntryId;
    }
    state.messages.set(item.runId, previous);
  },
  view: (state) => state,
});

export function transcriptSelection(log: SessionLogReader, leafId = log.leafId) {
  return transcriptBranch(log, leafId).selection;
}

export function runMessageAddresses(log: SessionLogReader, runId: string): Readonly<RunMessages> | undefined {
  return transcriptBranch(log).messages.get(runId);
}

/** Selected-branch call metadata is shared by domain queries and presentation. */
export function toolCall(log: SessionLogReader, runId: string, callId: string, leafId = log.leafId) {
  return transcriptBranch(log, leafId).calls.get(callKey(runId, callId));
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

/** First identified user submission in physical journal order, independent of the selected branch. */
export const firstUserInput = defineProjection({
  source: 'log',
  initial: (): { first?: { id: string; text: string } } => ({}),
  apply(state, entry) {
    if (state.first) return;
    const input = transcriptMessage(entry);
    if (isUserRecord(input) && input.messageId && input.origin.source === 'user')
      state.first = Object.freeze({
        id: entry.id,
        text: input.presentation.userText || input.presentation.label || '',
      });
  },
  view: (state) => state.first,
});
