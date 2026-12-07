import { storedMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import { projectToolResult, type ToolContentProjection } from './tool-projection.ts';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry } from './shared/stream.ts';

import type { RunHistory } from './run-records.ts';

const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);

/** Project visible messages and run attribution without constructing model context. */
export function projectTimeline(
  log: SessionLogReader,
  runs?: RunHistory,
  leafId = log.leafId,
  projectContent?: ToolContentProjection,
  activeRunId?: string,
) {
  const branch = log.branch(leafId);
  const branchIds = new Set(branch.map(({ id }) => id));
  const records = runs?.entries() ?? [];
  const settlements = runs?.settlements({ leafId, contains: (id) => branchIds.has(id) }) ?? [];
  const visibleRuns = new Set(settlements.map(({ data }) => data.id));
  if (activeRunId && leafId === log.leafId) visibleRuns.add(activeRunId);
  const timeline: RunHistoryEntry[] = [];
  const calls = new Map<string, unknown>();
  const toolArguments = ({ toolCallId }: NativeToolMessage, owner: string) =>
    calls.get(callKey(owner, toolCallId));
  let model: ModelChoice | undefined, thinkingLevel: ThinkingLevel | undefined;
  let index = 0;
  let runId: string | undefined;
  function advance(before: number) {
    for (; records[index] && records[index].seq < before; index++) {
      const { data: run } = records[index];
      if (!visibleRuns.has(run.id)) continue;
      runId = isRunning(run) ? run.id : undefined;
      const { id, state, error, createdAt, finishedAt } = run;
      if (state === 'failed' || state === 'cancelled' || state === 'interrupted')
        timeline.push({ type: 'termination', id, state, error, createdAt, finishedAt });
    }
  }
  for (const entry of branch) {
    advance(entry.seq);
    const commit = projectEntry(log, entry, runId, projectContent, toolArguments);
    if (commit.selection) ({ model, thinkingLevel } = commit.selection);
    for (const item of commit.entries) {
      if (item.type === 'message' && item.role === 'assistant')
        for (const part of item.content)
          if (part.type === 'toolCall') calls.set(callKey(item.runId, part.id), part.arguments);
      timeline.push(item);
    }
  }
  advance(Infinity);
  return { timeline, leafId, model, thinkingLevel, settled: settlements.at(-1)?.data };
}

/** Project the same committed entry for history and incremental replay. */
export function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
  runId: string | undefined,
  projectContent?: ToolContentProjection,
  toolArguments = (message: NativeToolMessage, owner: string): unknown => {
    for (let id = entry.parentId; id !== null; ) {
      const parent = log.entry(id);
      if (!parent) break;
      const data = transcriptMessage(parent);
      if (data?.runId === owner && data.message.role === 'assistant') {
        const call = data.message.content.find(
          (part) => part.type === 'toolCall' && part.id === message.toolCallId,
        );
        if (call?.type === 'toolCall') return call.arguments;
      }
      id = parent.parentId;
    }
  },
) {
  const data = transcriptMessage(entry);
  const stored = data ?? storedMessage(log, entry);
  const owner = stored?.runId ?? runId;
  const entries: HistoryEntry[] = displayRecords(entry).map((record) =>
    owner === undefined ? record : { ...record, runId: owner },
  );
  if (stored) {
    const { message, runId } = stored;
    if (message.role !== 'toolResult') entries.push(displayMessage(entry, message, runId));
    else
      entries.push({
        ...projectToolResult(runId, message, toolArguments(message, runId), projectContent),
        runId,
      });
  }
  return { entries, selection: data?.selection };
}
