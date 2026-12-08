import { storedMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import { projectToolResult, type ToolContentProjection } from './tool-projection.ts';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunHistoryEntry } from './shared/stream.ts';

import type { RunHistory } from './run-records.ts';

const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);

/** Project visible messages and run attribution without constructing model context. */
export function projectTimeline(
  log: SessionLogReader,
  runs?: RunHistory,
  leafId = log.leafId,
  projectContent?: ToolContentProjection,
) {
  const branch = log.branch(leafId);
  const branchIds = new Set(branch.map(({ id }) => id));
  const settlements = runs?.settlements({ leafId, contains: (id) => branchIds.has(id) }) ?? [];
  const timeline: RunHistoryEntry[] = [];
  const calls = new Map<string, unknown>();
  const toolArguments = ({ toolCallId }: NativeToolMessage, owner: string) =>
    calls.get(callKey(owner, toolCallId));
  let model: ModelChoice | undefined, thinkingLevel: ThinkingLevel | undefined;
  let index = 0;
  function advance(before: number) {
    for (let settlement; (settlement = settlements[index]) && settlement.seq < before; index++) {
      const { id, state, error, createdAt, finishedAt } = settlement.data;
      if (state === 'failed' || state === 'cancelled' || state === 'interrupted')
        timeline.push({
          type: 'termination',
          id,
          state,
          createdAt,
          ...(error === undefined ? {} : { error }),
          ...(finishedAt === undefined ? {} : { finishedAt }),
        });
    }
  }
  for (const entry of branch) {
    advance(entry.seq);
    const commit = projectEntry(log, entry, projectContent, toolArguments);
    if (commit.selection) ({ model, thinkingLevel } = commit.selection);
    for (const item of commit.entries) {
      if (item.type === 'message' && item.role === 'assistant')
        for (const part of item.content)
          if (part.type === 'toolCall') calls.set(callKey(item.runId, part.id), part.arguments);
      timeline.push(item);
    }
  }
  advance(Infinity);
  return {
    timeline,
    leafId,
    ...(model ? { model } : {}),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
  };
}

/** Project the same committed entry for history and incremental replay. */
export function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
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
  const displayRunId = stored?.runId ?? entry.displayGroup;
  const entries: HistoryEntry[] = displayRecords(entry).map((record) =>
    displayRunId === undefined ? record : { ...record, runId: displayRunId },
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
  return { entries, ...(data?.selection ? { selection: data.selection } : {}) };
}
