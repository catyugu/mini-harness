import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import type { SessionContext } from './model-context.ts';
import { originalMessage } from './tool-journal.ts';
import type { HistoryEntry } from '@mini-harness/sessions/message';
import { displayMessage, displayRecords } from '@mini-harness/sessions/projection';

export interface Transcript extends Pick<SessionContext, 'leafId' | 'model' | 'thinkingLevel'> {
  branchIds: Set<string>;
  timeline: HistoryEntry[];
  timelineSequences: number[];
}

const projections = new WeakMap<SessionLogReader, Transcript>();

export function projectTranscript(log: SessionLogReader, leafId?: string | null): Transcript {
  if (leafId !== undefined) return project(log, leafId);
  let current = projections.get(log);
  if (!current || current.leafId !== log.leafId) {
    current = project(log);
    projections.set(log, current);
  }
  return structuredClone(current);
}

/** Read projections are pure and never write synthetic history back into the transcript. */
function project(log: SessionLogReader, leafId?: string | null): Transcript {
  const state: Transcript = {
    leafId: leafId === undefined ? log.leafId : leafId,
    branchIds: new Set(),
    timeline: [],
    timelineSequences: [],
  };
  const calls = new Map<string, unknown>();
  for (const entry of log.branch(leafId)) {
    state.branchIds.add(entry.id);
    if (entry.type === 'message' && entry.selection) {
      state.model = entry.selection.model;
      state.thinkingLevel = entry.selection.thinkingLevel;
    }
    const start = state.timeline.length;
    state.timeline.push(...displayRecords(entry));
    const message = originalMessage(log, entry);
    if (message) {
      if (message.role === 'assistant')
        for (const block of message.content)
          if (block.type === 'toolCall') calls.set(block.id, block.arguments);
      state.timeline.push(
        displayMessage(
          entry,
          message,
          undefined,
          message.role === 'toolResult' ? calls.get(message.toolCallId) : undefined,
        ),
      );
    }
    for (let index = start; index < state.timeline.length; index++) state.timelineSequences.push(entry.seq);
  }
  return state;
}
