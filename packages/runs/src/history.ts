import { originalMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry } from './shared/run-state.ts';

import type { runRecords } from './run-records.ts';

/** Project visible messages and run attribution without constructing model context. */
export function projectTimeline(
  log: SessionLogReader,
  records: ReturnType<typeof runRecords> = [],
  leafId = log.leafId,
) {
  const branch = log.branch(leafId);
  const branchIds = new Set(branch.map(({ id }) => id));
  const timeline: RunHistoryEntry[] = [];
  const calls = new Map<string, unknown>();
  let model: ModelChoice | undefined, thinkingLevel: ThinkingLevel | undefined;
  let index = 0;
  let runId: string | undefined;
  function advance(before: number) {
    for (; records[index] && records[index].seq < before; index++) {
      const { parentId, data: run } = records[index];
      runId = isRunning(run) ? run.id : undefined;
      const { id, state, error, createdAt, finishedAt } = run;
      if (
        (parentId === null || branchIds.has(parentId)) &&
        (state === 'failed' || state === 'cancelled' || state === 'interrupted')
      )
        timeline.push({ type: 'termination', id, state, error, createdAt, finishedAt });
    }
  }
  for (const entry of branch) {
    advance(entry.seq);
    const commit = projectEntry(log, entry, runId, (message) => calls.get(message.toolCallId));
    if (commit.selection) ({ model, thinkingLevel } = commit.selection);
    for (const item of commit.entries) {
      if (item.type === 'message' && item.role === 'assistant')
        for (const part of item.content) if (part.type === 'toolCall') calls.set(part.id, part.arguments);
      timeline.push(item);
    }
  }
  advance(Infinity);
  return { timeline, leafId, model, thinkingLevel };
}

/** Project the same committed entry for history and incremental replay. */
export function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
  runId: string | undefined,
  toolArguments = (message: NativeToolMessage): unknown => {
    for (let id = entry.parentId; id !== null; ) {
      const parent = log.entry(id);
      if (!parent) break;
      const messageAtParent = transcriptMessage(parent)?.message;
      if (messageAtParent?.role === 'assistant') {
        const call = messageAtParent.content.find(
          (part) => part.type === 'toolCall' && part.id === message.toolCallId,
        );
        if (call?.type === 'toolCall') return call.arguments;
      }
      id = parent.parentId;
    }
  },
) {
  const entries: HistoryEntry[] = displayRecords(entry, runId);
  const data = transcriptMessage(entry);
  const message = data?.message ?? originalMessage(log, entry);
  if (message)
    entries.push(
      displayMessage(
        entry,
        message,
        message.role === 'toolResult' ? runId : data?.runId,
        message.role === 'toolResult' ? toolArguments(message) : undefined,
      ),
    );
  return { entries, selection: data?.selection };
}
