import type { PluginEntry } from '@mini-harness/sessions/log-api';
import type { PluginRecordQuery, Sessions } from '@mini-harness/sessions/records';
import { transcriptMessage } from './transcript.ts';
import { isRunning, type RunInfo } from './shared/stream.ts';

export const settledPrefix = 'settled:';
const namespace = 'runs/history';

export function runRecords(sessions: Sessions, id: string, query?: PluginRecordQuery) {
  return sessions.pluginRecords<RunInfo>(id, namespace, query);
}

export function runOnBranch(
  { parentId, data: run }: PluginEntry<RunInfo>,
  branchIds: ReadonlySet<string>,
  leafId: string | null,
) {
  return run.inputEntryId === null
    ? parentId === leafId
    : branchIds.has(run.inputEntryId) && (parentId === null || branchIds.has(parentId));
}

export function settlement(sessions: Sessions, id: string, runId: string) {
  return runRecords(sessions, id, { key: settledPrefix + runId })[0]?.data;
}

export function runAnswer(sessions: Sessions, run: RunInfo): string | undefined {
  if (run.state !== 'completed' || !run.answerEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.answerEntryId))?.message;
  if (message?.role === 'assistant')
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
}

export function recordRun(sessions: Sessions, run: RunInfo) {
  sessions.log(run.sessionId).append({
    type: 'plugin-record',
    namespace,
    scope: 'session',
    key: (isRunning(run) ? 'active:' : settledPrefix) + run.id,
    data: run,
  });
}
