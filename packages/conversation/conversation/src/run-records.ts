import { defineProjection } from '@mini-harness/sessions/projection';
import { recordIn, type PluginEntry } from '@mini-harness/sessions/log-api';
import type { SessionHistoryPosition, Sessions } from '@mini-harness/sessions';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { eventDelivery } from './session-events.ts';
import { deliveredAnswer } from './shared/message.ts';
import { isRunning, type RunInfo } from './shared/stream.ts';

export const runNamespace = 'runs/history';
type Branch = { leafId: string | null; contains: (id: string) => boolean };

function onBranch({ parentId, data }: PluginEntry<RunInfo>, branch?: Branch) {
  if (isRunning(data)) return false;
  if (!branch) return true;
  return data.inputEntryId === null
    ? parentId === branch.leafId
    : branch.contains(data.inputEntryId) && (parentId === null || branch.contains(parentId));
}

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

  settlements(branch?: Branch) {
    return [...this.records.values()].filter((record) => onBranch(record, branch));
  }

  latest(branch: Branch) {
    let latest: RunInfo | undefined;
    for (const record of this.records.values()) if (onBranch(record, branch)) latest = record.data;
    return latest;
  }
}

export const runProjection = defineProjection<
  RunHistory,
  { history: RunHistory; branch: Branch },
  Pick<SessionHistoryPosition, 'leafId'>
>({
  source: 'log',
  initial: () => new RunHistory(),
  apply(history, entry) {
    const record = recordIn<RunInfo>(entry, runNamespace);
    if (record) history.remember(record);
  },
  view: (history, position, _, ancestry) => ({
    history,
    branch: { leafId: position.leafId, contains: (id) => ancestry.has(id) },
  }),
});

export const runMessages = defineProjection({
  source: 'branch',
  initial: () => new Map<string, Pick<RunInfo, 'inputEntryId' | 'assistantEntryId'>>(),
  apply(runs, entry) {
    const message = transcriptMessage(entry);
    const event = eventDelivery(entry);
    const runId = message?.runId ?? event?.runId;
    if (!runId) return;
    const current = runs.get(runId) ?? { inputEntryId: null };
    if (isUserRecord(message) || event) {
      if (!event || current.inputEntryId === null) current.inputEntryId = entry.id;
      delete current.assistantEntryId;
    } else if (message?.message.role === 'assistant') current.assistantEntryId = entry.id;
    runs.set(runId, current);
  },
  view: (runs) => runs,
});

export function runAnswer(sessions: Sessions, run: RunInfo): string | undefined {
  if (run.state !== 'completed' || !run.assistantEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.assistantEntryId))?.message;
  if (message?.role === 'assistant') return deliveredAnswer(message.content);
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
