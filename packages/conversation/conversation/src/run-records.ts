import { defineProjection } from '@mini-harness/sessions/projection';
import { recordIn, type PluginEntry } from '@mini-harness/sessions/log-api';
import type { SessionHistoryPosition, Sessions } from '@mini-harness/sessions/records';
import { transcriptMessage } from './transcript.ts';
import { isRunning, type RunInfo } from './shared/stream.ts';

export const runNamespace = 'runs/history';
export class RunHistory {
  private readonly records = new Map<string, PluginEntry<RunInfo>>();

  remember(record: PluginEntry<RunInfo>) {
    this.records.delete(record.data.id);
    this.records.set(record.data.id, record);
  }

  unfinished() {
    const last = [...this.records.values()].at(-1)?.data;
    if (last && isRunning(last)) return last;
  }

  settlement(runId: string) {
    const run = this.records.get(runId)?.data;
    if (run && !isRunning(run)) return run;
  }

  settlements(branch?: { leafId: string | null; contains: (id: string) => boolean }) {
    return [...this.records.values()].filter((record) => {
      const { parentId, data } = record;
      if (isRunning(data)) return false;
      if (!branch) return true;
      const { leafId, contains } = branch;
      return data.inputEntryId === null
        ? parentId === leafId
        : contains(data.inputEntryId) && (parentId === null || contains(parentId));
    });
  }

  latest(branch: { leafId: string | null; contains: (id: string) => boolean }) {
    return this.settlements(branch).at(-1)?.data;
  }
}

export const runProjection = defineProjection<
  RunHistory,
  { history: RunHistory; latest: RunInfo | undefined },
  SessionHistoryPosition
>({
  source: 'log',
  initial: () => new RunHistory(),
  apply(history, entry) {
    const record = recordIn<RunInfo>(entry, runNamespace);
    if (record) history.remember(record);
  },
  view: (history, position, _, ancestry) => ({
    history,
    latest: history.latest({ leafId: position.leafId, contains: (id) => ancestry.has(id) }),
  }),
});

export function runAnswer(sessions: Sessions, run: RunInfo): string | undefined {
  if (run.state !== 'completed' || !run.answerEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.answerEntryId))?.message;
  if (message?.role === 'assistant')
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
}

export function recordRun(sessions: Sessions, run: RunInfo) {
  sessions.log(run.sessionId).append({
    type: 'plugin-record',
    namespace: runNamespace,
    category: 'execution',
    key: run.id,
    data: run,
  });
}
