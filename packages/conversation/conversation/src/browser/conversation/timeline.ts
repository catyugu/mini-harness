import type { LiveRecord, RunHistoryEntry } from '@mini-harness/conversation-execution/stream';
import type { MessageContent, ViewMessage } from '@mini-harness/conversation-execution/message';

export const textOf = (content: MessageContent = []) =>
  content
    .filter((part) => part.type === 'text')
    .map(({ text }) => text)
    .join('\n');

export function hasContent(entry: RunHistoryEntry) {
  if (entry.type !== 'message') return true;
  if (entry.role === 'user') return Boolean(entry.text || entry.attachments.length);
  return entry.content.some((part) => part.type === 'text' && Boolean(part.text));
}

export type TurnPart = { type: 'text'; id: string; text: string } | { type: 'partial' } | LiveRecord;

interface Turn {
  type: 'turn';
  id: string;
  runId: string | undefined;
  execution: TurnPart[];
  reply: TurnPart[];
  messages?: [AssistantMessage, ...AssistantMessage[]];
}

type AssistantMessage = Extract<ViewMessage, { role: 'assistant' }>;

function appendRecord(turn: Turn, record: LiveRecord) {
  turn.execution.push(...turn.reply, record);
  turn.reply = [];
}

type HistoryRow = Exclude<RunHistoryEntry, { role: 'assistant' }> | Turn;

export function groupHistory(
  entries: readonly RunHistoryEntry[],
  runId: string | undefined,
  hasPartial: boolean,
  records: readonly LiveRecord[],
): HistoryRow[] {
  const rows: HistoryRow[] = [];
  let boundary: string | undefined;
  let turn: Turn | undefined;
  function finish() {
    if (turn && (turn.execution.length || turn.reply.length)) rows.push(turn);
    turn = undefined;
  }

  function response(runId?: string): Turn {
    if (turn?.runId !== runId) finish();
    return (turn ??= {
      type: 'turn',
      id: JSON.stringify([boundary, runId]),
      runId,
      execution: [],
      reply: [],
    });
  }

  for (const entry of entries) {
    if (entry.type === 'record' && entry.runId) {
      appendRecord(response(entry.runId), entry);
      continue;
    }
    if (entry.type !== 'message' || entry.role === 'user') {
      finish();
      boundary = entry.id;
      if (hasContent(entry)) rows.push(entry);
      continue;
    }
    const current = response(entry.runId);
    if (current.messages) current.messages.push(entry);
    else current.messages = [entry];
    const parts = current.reply;
    const blocks = entry.content;
    let adjacent = true;
    for (const [index, block] of blocks.entries()) {
      const id = entry.id + ':' + index;
      if (block.type === 'text' && block.text) {
        const previous = parts.at(-1);
        if (adjacent && previous?.type === 'text') previous.text += (index === 0 ? '\n\n' : '') + block.text;
        else parts.push({ type: 'text', id, text: block.text });
        adjacent = true;
      } else {
        adjacent = false;
      }
    }
  }
  for (const entry of records) appendRecord(response(runId), entry);
  if (hasPartial) response(runId).reply.push({ type: 'partial' });
  finish();
  return rows;
}
