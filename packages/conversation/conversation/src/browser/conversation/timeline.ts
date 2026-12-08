import type { LiveRecord, RunHistoryEntry } from '@mini-harness/conversation-execution/stream';
import type { MessageContent, ViewMessage } from '@mini-harness/conversation-execution/message';
import type { MessageFooterTarget } from '../history-api.ts';

export const textOf = (content: MessageContent = []) =>
  content
    .filter((part) => part.type === 'text')
    .map(({ text }) => text)
    .join('\n');

export function hasContent(entry: RunHistoryEntry) {
  if (entry.type !== 'message') return true;
  if (entry.role === 'user' && entry.attachments.length) return true;
  return entry.content.some((part) => part.type === 'text' && Boolean(part.text));
}

type TurnPart = { type: 'text'; id: string; text: string } | { type: 'partial' } | LiveRecord;

type Turn = {
  type: 'turn';
  id: string;
  runId: string | undefined;
  parts: TurnPart[];
  target: Extract<MessageFooterTarget, { type: 'assistant-turn' }> | undefined;
};

export function splitTurn(parts: TurnPart[]) {
  let boundary = parts.length;
  while (boundary && parts[boundary - 1].type !== 'record') boundary--;
  return { execution: parts.slice(0, boundary), reply: parts.slice(boundary) };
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
  let assistant: ViewMessage[] = [];

  function finish() {
    if (turn?.parts.length) {
      if (assistant.length) {
        turn.target = {
          type: 'assistant-turn',
          id: assistant[0].id,
          messages: assistant,
          rawText: turn.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n'),
        };
      }
      rows.push(turn);
    }
    turn = undefined;
    assistant = [];
  }

  function response(runId?: string) {
    if (turn?.runId !== runId) finish();
    return (turn ??= {
      type: 'turn',
      id: JSON.stringify([boundary, runId]),
      runId,
      parts: [],
      target: undefined,
    });
  }

  for (const entry of entries) {
    if (entry.type === 'record' && entry.runId) {
      response(entry.runId).parts.push(entry);
      continue;
    }
    if (entry.type !== 'message' || entry.role === 'user') {
      finish();
      boundary = entry.id;
      if (hasContent(entry)) rows.push(entry);
      continue;
    }
    const { parts } = response(entry.runId);
    assistant.push(entry);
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
  for (const entry of records) response(runId).parts.push(entry);
  if (hasPartial) response(runId).parts.push({ type: 'partial' });
  finish();
  return rows;
}
