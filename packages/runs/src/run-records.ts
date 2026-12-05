import type { PluginRecordQuery, SessionStore } from '@mini-harness/sessions/records';
import { isRunning, type RunInfo } from './shared/run-state.ts';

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
