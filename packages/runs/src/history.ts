import { projectTranscript } from './transcript.ts';
import type { PluginRecordQuery, SessionStore } from '@mini-harness/sessions/records';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry, type RunInfo } from './shared/run-state.ts';

const runPrefix = 'run:';
export const settledPrefix = runPrefix + 'settled:';
const owner = { pluginId: 'runs', instanceId: 'runs' };

export function runRecords(sessions: SessionStore, id: string, query?: PluginRecordQuery) {
  return sessions.pluginRecords<RunInfo>(id, owner, { keyPrefix: runPrefix, ...query });
}

export function recordRun(sessions: SessionStore, run: RunInfo) {
  sessions.log(run.sessionId).append({
    type: 'plugin-record',
    owner,
    scope: 'session',
    key: (isRunning(run) ? runPrefix + 'active:' : settledPrefix) + run.id,
    data: run,
  });
}

export function projectTimeline(
  log: SessionLogReader,
  records: ReturnType<typeof runRecords>,
  leafId?: string | null,
) {
  const { timeline, timelineSequences, model, thinkingLevel, leafId: leaf } = projectTranscript(log, leafId);
  const branch = new Set(log.branch(leafId).map(({ id }) => id));
  const entries: RunHistoryEntry[] = [];
  let index = 0;
  let runId: string | undefined;
  function advance(before: number) {
    for (; records[index] && records[index].seq < before; index++) {
      const { parentId, data: run } = records[index];
      runId = isRunning(run) ? run.id : undefined;
      const { id, state, error, startedAt, finishedAt } = run;
      if (
        (parentId === null || branch.has(parentId)) &&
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
