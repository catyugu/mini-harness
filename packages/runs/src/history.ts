import { projectTranscript } from './transcript.ts';
import type { PluginRecordQuery, SessionStore } from '@mini-harness/sessions/records';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry, type RunInfo } from './shared/run-state.ts';

export const settledPrefix = 'settled:';
const namespace = 'runs/history';

export function runRecords(sessions: SessionStore, id: string, query?: PluginRecordQuery) {
  return sessions.pluginRecords<RunInfo>(id, namespace, query);
}

export function recordRun(sessions: SessionStore, run: RunInfo) {
  sessions.log(run.sessionId).append({
    type: 'plugin-record',
    namespace,
    scope: 'session',
    key: (isRunning(run) ? 'active:' : settledPrefix) + run.id,
    data: run,
  });
}

export function projectTimeline(
  log: SessionLogReader,
  records: ReturnType<typeof runRecords>,
  leafId?: string | null,
) {
  const {
    timeline,
    timelineSequences,
    model,
    thinkingLevel,
    leafId: leaf,
    branchIds,
  } = projectTranscript(log, leafId);
  const entries: RunHistoryEntry[] = [];
  let index = 0;
  let runId: string | undefined;
  function advance(before: number) {
    for (; records[index] && records[index].seq < before; index++) {
      const { parentId, data: run } = records[index];
      runId = isRunning(run) ? run.id : undefined;
      const { id, state, error, startedAt, finishedAt } = run;
      if (
        (parentId === null || branchIds.has(parentId)) &&
        (state === 'failed' || state === 'cancelled' || state === 'interrupted')
      )
        entries.push({ type: 'termination', id, state, error, startedAt, finishedAt });
    }
  }
  for (const [position, entry] of timeline.entries()) {
    advance(timelineSequences[position]);
    if (runId) {
      entry.runId = runId;
      if (entry.type === 'message' && entry.role === 'assistant') delete entry.error;
    }
    entries.push(entry);
  }
  advance(Infinity);
  return { timeline: entries, leafId: leaf, model, thinkingLevel };
}
