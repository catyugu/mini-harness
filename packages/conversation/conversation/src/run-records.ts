import { defineProjection } from '@mini-harness/session-projection';
import { recordIn, type PluginEntry } from '@mini-harness/session-log';
import type { SessionHistoryPosition } from '@mini-harness/session-log';
import type { Sessions } from '@mini-harness/sessions';
import { isUserRecord, transcriptMessage } from '@mini-harness/session-transcript';
import { eventDelivery } from '@mini-harness/session-event-delivery';
import { deliveredAnswer } from '@mini-harness/conversation-stream';
import { isRunning, type RunInfo } from '@mini-harness/conversation-stream';

export const runNamespace = 'runs/history';
type Branch = { leafId: string | null; ancestry: ReadonlySet<string | null> };

function onBranch({ parentId, data }: PluginEntry<RunInfo>, branch?: Branch) {
  if (isRunning(data)) return false;
  if (!branch) return true;
  return data.inputEntryId === null
    ? parentId === branch.leafId
    : branch.ancestry.has(data.inputEntryId) && branch.ancestry.has(parentId);
}

// Full reads and indexed summaries share the same revision and never expose the writable map.
export const runHistory = defineProjection({
  source: 'log',
  initial: () => new Map<string, PluginEntry<RunInfo>>(),
  apply(records, entry) {
    const record = recordIn<RunInfo>(entry, runNamespace);
    if (!record) return;
    records.delete(record.data.id);
    records.set(record.data.id, record);
  },
  view(records, _position: SessionHistoryPosition, leafId, ancestry) {
    const branch = { leafId, ancestry };
    let latest: RunInfo | undefined;
    let last: RunInfo | undefined;
    for (const record of records.values()) {
      last = record.data;
      if (onBranch(record, branch)) latest = last;
    }
    return {
      latest,
      unfinished: last && isRunning(last) ? last : undefined,
      settlement(id: string) {
        const run = records.get(id)?.data;
        if (run && !isRunning(run)) return run;
      },
      settlements(branch?: Branch) {
        return [...records.values()].filter((record) => onBranch(record, branch));
      },
    };
  },
}).indexed;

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
