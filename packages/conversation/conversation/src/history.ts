import { freezeJson } from '@mini-harness/platform/json';
import { eventDelivery } from './session-events.ts';
import { storedMessage, toolCall } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import { runTermination } from './shared/stream.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { defineProjection, displayRecords } from '@mini-harness/sessions/projection';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import { projectToolResult, type ToolContentProjection } from './tool-projection.ts';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunHistoryEntry } from './shared/stream.ts';

import type { RunHistory } from './run-records.ts';

interface TimelineState {
  rows: { seq: number; entries: HistoryEntry[] }[];
  selection?: ResolvedModelOptions;
}

export function createTimelineProjection(content?: (sessionId: string) => ToolContentProjection) {
  const read = defineProjection<
    TimelineState,
    { state: TimelineState; ancestry: ReadonlySet<string | null> }
  >({
    source: 'branch',
    initial: () => ({ rows: [] }),
    apply(state, entry, log) {
      const projected = projectEntry(log, entry, content?.(log.sessionId));
      freezeJson(projected.entries);
      state.rows.push({ seq: entry.seq, entries: projected.entries });
      if (projected.selection) state.selection = projected.selection;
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
          const termination = runTermination(settlement.data);
          if (termination) timeline.push(termination);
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

/** Project the same committed entry for history and incremental replay. */
function projectEntry(
  log: SessionLogReader,
  entry: SessionEntry,
  projectContent: ToolContentProjection | undefined,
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
        ...projectToolResult(
          runId,
          message,
          toolCall(log, runId, message.toolCallId, entry.id)?.arguments,
          projectContent,
        ),
        runId,
      });
  }
  const selection = data?.selection ?? eventDelivery(entry)?.selection;
  return { entries, ...(selection ? { selection } : {}) };
}
