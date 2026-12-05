import { storedMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry } from './shared/stream.ts';

import type { runRecords } from './run-records.ts';

type PresentToolResult = (
  log: SessionLogReader,
  entry: SessionEntry,
  runId: string,
  message: NativeToolMessage,
) => SessionDisplayRecord;

/** Project visible messages and run attribution without constructing model context. */
export function projectTimeline(
  log: SessionLogReader,
  records: ReturnType<typeof runRecords> = [],
  leafId = log.leafId,
  presentToolResult?: PresentToolResult,
) {
  const branch = log.branch(leafId);
  const branchIds = new Set(branch.map(({ id }) => id));
  const timeline: RunHistoryEntry[] = [];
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
    const commit = projectEntry(log, entry, runId, presentToolResult);
    if (commit.selection) ({ model, thinkingLevel } = commit.selection);
    timeline.push(...commit.entries);
  }
  advance(Infinity);
  return { timeline, leafId, model, thinkingLevel };
}

/** Project the same committed entry for history and incremental replay. */
export function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
  runId: string | undefined,
  presentToolResult?: PresentToolResult,
) {
  const entries: HistoryEntry[] = displayRecords(entry).map((record) =>
    runId ? { ...record, runId } : record,
  );
  const data = transcriptMessage(entry);
  const stored = data ?? storedMessage(log, entry);
  if (stored) {
    const { message, runId } = stored;
    if (message.role !== 'toolResult') entries.push(displayMessage(entry, message, runId));
    else if (presentToolResult) entries.push({ ...presentToolResult(log, entry, runId, message), runId });
  }
  return { entries, selection: data?.selection };
}
