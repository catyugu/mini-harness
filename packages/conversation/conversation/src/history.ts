import { freezeJson } from '@mini-harness/platform/json';
import { transcriptSelection } from './model-context.ts';
import { deliveredToolResult, toolCall } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import { runTermination } from './shared/stream.ts';
import type { HistoryEntry } from './shared/message.ts';
import { transcriptMessage } from './transcript.ts';
import { eventDelivery } from './session-events.ts';
import { defineProjection, displayRecords } from '@mini-harness/sessions/projection';
import { projectToolResult, type ToolContentProjection } from './tool-projection.ts';
import type { SessionEntry, SessionLogReader } from '@mini-harness/sessions/log-api';
import type { RunHistoryEntry } from './shared/stream.ts';

import type { RunHistory } from './run-records.ts';

interface TimelineState {
  rows: { seq: number; entries: HistoryEntry[] }[];
}

export function createTimelineProjection(content?: (sessionId: string) => ToolContentProjection) {
  const read = defineProjection<
    TimelineState,
    { state: TimelineState; ancestry: ReadonlySet<string | null> }
  >({
    source: 'branch',
    initial: () => ({ rows: [] }),
    apply(state, entry, log) {
      const entries = projectEntry(log, entry, content?.(log.sessionId));
      freezeJson(entries);
      state.rows.push({ seq: entry.seq, entries });
    },
    view: (state, _log, _leaf, ancestry) => ({ state, ancestry }),
  });
  return {
    entry(log: SessionLogReader, entry: SessionEntry) {
      const { state } = read(log, entry.id);
      const selection = transcriptSelection(log, entry.id);
      return {
        entries: state.rows.at(-1)!.entries,
        ...(selection ? { selection } : {}),
      };
    },
    history(log: SessionLogReader, runs?: RunHistory, leafId = log.leafId) {
      const { state, ancestry } = read(log, leafId);
      const selection = transcriptSelection(log, leafId);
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
      return { timeline, leafId, ...(selection ? { selection } : {}) };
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
  const tool = deliveredToolResult(log, entry);
  const stored = tool ?? data;
  const displayRunId = stored?.runId ?? entry.displayGroup;
  const entries: HistoryEntry[] = displayRecords(entry).map((record) =>
    displayRunId === undefined ? record : { ...record, runId: displayRunId },
  );
  const delivery = eventDelivery(entry);
  if (delivery) entries.push({ type: 'continuation', id: entry.id, runId: delivery.runId });
  if (stored) {
    const { message, runId } = stored;
    if (message.role !== 'toolResult') entries.push(displayMessage(entry, message, runId));
    else if (tool)
      entries.push({
        ...projectToolResult(
          runId,
          message,
          tool.fact,
          toolCall(log, runId, message.toolCallId, entry.id)?.arguments,
          projectContent,
        ),
        runId,
      });
  }
  return entries;
}
