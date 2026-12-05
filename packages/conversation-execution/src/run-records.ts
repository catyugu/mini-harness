import type { PluginRecordQuery, SessionStore } from '@mini-harness/sessions/records';
import { transcriptMessage } from './transcript.ts';
import { isRunning, type RunInfo } from './shared/run-state.ts';

export const settledPrefix = 'settled:';
const namespace = 'runs/history';

export function runRecords(sessions: SessionStore, id: string, query?: PluginRecordQuery) {
  return sessions.pluginRecords<RunInfo>(id, namespace, query);
}

export function settlement(sessions: SessionStore, id: string, runId: string) {
  return runRecords(sessions, id, { key: settledPrefix + runId })[0]?.data;
}

export function runAnswer(sessions: SessionStore, run: RunInfo): string | undefined {
  if (run.state !== 'completed' || !run.answerEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.answerEntryId))?.message;
  if (message?.role === 'assistant')
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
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
