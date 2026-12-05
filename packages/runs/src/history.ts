import { originalMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { SessionContext } from './model-context.ts';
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

/** Project visible messages and run attribution without constructing model context. */
export function projectTimeline(
  log: SessionLogReader,
  records: ReturnType<typeof runRecords> = [],
  leafId = log.leafId,
) {
  const branch = log.branch(leafId);
  const branchIds = new Set(branch.map(({ id }) => id));
  const timeline: RunHistoryEntry[] = [];
  const calls = new Map<string, unknown>();
  let model: SessionContext['model'], thinkingLevel: SessionContext['thinkingLevel'];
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
        timeline.push({ type: 'termination', id, state, error, startedAt, finishedAt });
    }
  }
  for (const entry of branch) {
    advance(entry.seq);
    const selection = transcriptMessage(entry)?.selection;
    if (selection) ({ model, thinkingLevel } = selection);
    timeline.push(...displayRecords(entry, runId));
    const message = originalMessage(log, entry);
    if (!message) continue;
    if (message.role === 'assistant')
      for (const block of message.content)
        if (block.type === 'toolCall') calls.set(block.id, block.arguments);
    timeline.push(
      displayMessage(
        entry,
        message,
        runId,
        message.role === 'toolResult' ? calls.get(message.toolCallId) : undefined,
      ),
    );
  }
  advance(Infinity);
  return { timeline, leafId, model, thinkingLevel };
}
