import { freezeJson } from '@mini-harness/immutable-json';
import { deliveredToolResult, toolExecution } from '@mini-harness/tool-journal';
import { displayMessage } from './message-view.ts';
import { runTermination, mergeTimeline } from '@mini-harness/conversation-stream';
import type { HistoryEntry } from '@mini-harness/conversation-stream';
import { toolCall, transcriptMessage, transcriptSelection } from '@mini-harness/session-transcript';
import { eventDelivery } from '@mini-harness/session-event-delivery';
import { defineProjection } from '@mini-harness/session-projection';
import { displayRecords } from '@mini-harness/session-record-view';
import type { ToolPresentationActivity } from '@mini-harness/tool-display';
import type { SessionDisplayRecord } from '@mini-harness/record-presentation';

type ProjectTool = (
  source: { sessionId: string; runId: string },
  activity: Extract<ToolPresentationActivity, { type: 'history' }>,
) => SessionDisplayRecord | undefined | void;
import type { SessionEntry, SessionLogReader } from '@mini-harness/session-log';
import type { RunHistoryEntry } from '@mini-harness/conversation-stream';

import { runHistory, runNamespace } from './run-records.ts';

type TimelineRow = { seq: number; entries: HistoryEntry[] };

export function createTimelineProjection(projectTool?: ProjectTool) {
  const read = defineProjection<TimelineRow[], { rows: TimelineRow[]; ancestry: ReadonlySet<string | null> }>(
    {
      source: 'branch',
      initial: () => [],
      apply(rows, entry, log) {
        const entries = projectEntry(log, entry, projectTool);
        freezeJson(entries);
        rows.push({ seq: entry.seq, entries });
      },
      view: (rows, _log, _leaf, ancestry) => ({ rows, ancestry }),
    },
  );
  return {
    entry(log: SessionLogReader, entry: SessionEntry) {
      const { rows } = read(log, entry.id);
      const selection = transcriptSelection(log, entry.id);
      return {
        entries: rows.at(-1)!.entries,
        ...(selection ? { selection } : {}),
      };
    },
    history(log: SessionLogReader, leafId = log.leafId) {
      const { rows, ancestry } = read(log, leafId);
      const selection = transcriptSelection(log, leafId);
      const settlements = log.position.hasRecords(runNamespace)
        ? runHistory(log.position, (after) => log.entries(after)).settlements({
            leafId,
            ancestry,
          })
        : [];
      const timeline = new Map<string, RunHistoryEntry>();
      let index = 0;
      function advance(before: number) {
        for (let settlement; (settlement = settlements[index]) && settlement.seq < before; index++) {
          const termination = runTermination(settlement.data);
          if (termination) mergeTimeline(timeline, [termination]);
        }
      }
      for (const row of rows) {
        advance(row.seq);
        mergeTimeline(timeline, row.entries);
      }
      advance(Infinity);
      return { timeline: [...timeline.values()], leafId, ...(selection ? { selection } : {}) };
    },
  };
}

/** Project the same committed entry for history and incremental replay. */
function projectEntry(log: SessionLogReader, entry: SessionEntry, projectTool: ProjectTool | undefined) {
  const data = transcriptMessage(entry);
  const delivered = deliveredToolResult(log, entry);
  const tool = delivered ?? toolExecution(entry);
  const displayRunId = (tool ?? data)?.runId ?? entry.displayGroup;
  const entries: HistoryEntry[] = displayRecords(entry).map((record) =>
    displayRunId === undefined ? record : { ...record, runId: displayRunId },
  );
  const delivery = eventDelivery(entry);
  if (delivery) entries.push({ type: 'continuation', id: entry.id, runId: delivery.runId });
  if (data) entries.push(displayMessage(entry, data.message, data.runId));
  if (tool) {
    const { fact, runId } = tool;
    const record = projectTool?.(
      { sessionId: log.sessionId, runId },
      {
        type: 'history',
        fact,
        ...(delivered ? { message: delivered.message } : {}),
        arguments: toolCall(log, runId, fact.toolCallId, entry.id)?.call.arguments,
      },
    );
    if (record) entries.push({ ...record, runId });
  }
  return entries;
}
