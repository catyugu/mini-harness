import { freezeJson } from '@mini-harness/platform/json';
import { eventDelivery } from './session-events.ts';
import { storedMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { defineProjection, displayRecords } from '@mini-harness/sessions/projection';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { NativeToolMessage } from '@mini-harness/llm/api';
import { projectToolResult, type ToolContentProjection } from './tool-projection.ts';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunHistoryEntry } from './shared/stream.ts';

import type { RunHistory } from './run-records.ts';

const callKey = (runId: string, callId: string) => JSON.stringify([runId, callId]);

interface TimelineState {
  rows: { seq: number; entries: HistoryEntry[] }[];
  calls: Map<string, unknown>;
  selection?: ResolvedModelOptions;
}

export function createTimelineProjection(content?: (sessionId: string) => ToolContentProjection) {
  const read = defineProjection<
    TimelineState,
    { state: TimelineState; ancestry: ReadonlySet<string | null> }
  >({
    source: 'branch',
    initial: () => ({ rows: [], calls: new Map() }),
    apply(state, entry, log) {
      const projected = projectEntry(log, entry, content?.(log.sessionId), (message, runId) =>
        state.calls.get(callKey(runId, message.toolCallId)),
      );
      freezeJson(projected.entries);
      state.rows.push({ seq: entry.seq, entries: projected.entries });
      if (projected.selection) state.selection = projected.selection;
      for (const item of projected.entries) {
        if (item.type === 'message' && item.role === 'assistant')
          for (const part of item.content)
            if (part.type === 'toolCall') state.calls.set(callKey(item.runId, part.id), part.arguments);
      }
    },
    view: (state, _log, _leaf, ancestry) => ({ state, ancestry }),
  });
  return {
    entry(log: SessionLogReader, entry: SessionEntry) {
      const { state } = read(log, entry.id);
      return {
        entries: state.rows.at(-1)!.entries,
        ...(state.selection ? { selection: state.selection } : {}),
      };
    },
    history(log: SessionLogReader, runs?: RunHistory, leafId = log.leafId) {
      const { state, ancestry } = read(log, leafId);
      const settlements = runs?.settlements({ leafId, contains: (id) => ancestry.has(id) }) ?? [];
      const timeline: RunHistoryEntry[] = [];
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
      for (const row of state.rows) {
        advance(row.seq);
        timeline.push(...row.entries);
      }
      advance(Infinity);
      return { timeline, leafId, ...(state.selection ? { selection: state.selection } : {}) };
    },
  };
}

const timelineProjection = createTimelineProjection();
export const projectTimeline = timelineProjection.history;

/** Project the same committed entry for history and incremental replay. */
export function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
  projectContent: ToolContentProjection | undefined,
  toolArguments: (message: NativeToolMessage, owner: string) => unknown,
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
  const selection = data?.selection ?? eventDelivery(entry)?.selection;
  return { entries, ...(selection ? { selection } : {}) };
}
