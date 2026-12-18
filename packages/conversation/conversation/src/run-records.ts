import {
  defineProjection,
  recordIn,
  type PluginEntry,
  type SessionHistoryPosition,
} from '@mini-harness/session-log';
import type { Sessions } from '@mini-harness/sessions';
import { isUserRecord, transcriptMessage } from '@mini-harness/session-transcript';
import { eventDelivery } from '@mini-harness/session-event-delivery';
import { deliveredAnswer } from '@mini-harness/conversation-stream';
import { isRunning, type RunInfo } from '@mini-harness/conversation-stream';

export const runNamespace = 'runs/history';
type Branch = { leafId: string | null; contains(id: string | null): boolean };

function onBranch({ parentId, data }: PluginEntry<RunInfo>, branch?: Branch) {
  if (isRunning(data)) return false;
  if (!branch) return true;
  return data.inputEntryId === null
    ? parentId === branch.leafId
    : branch.contains(data.inputEntryId) && branch.contains(parentId);
}

type RunLedger = {
  rows: Map<string, PluginEntry<RunInfo>>;
  appended: PluginEntry<RunInfo>[];
  sequence: number;
  leafId: string | null;
  last?: PluginEntry<RunInfo>;
  latest?: PluginEntry<RunInfo>;
};

// Physical order decides overwrites. Branch eligibility is independent of the last physical record.
export const runHistory = defineProjection({
  source: 'log',
  initial: (): RunLedger => ({ rows: new Map(), appended: [], sequence: 0, leafId: null }),
  apply(ledger, entry) {
    const record = recordIn<RunInfo>(entry, runNamespace);
    if (!record) return;
    ledger.rows.delete(record.data.id);
    ledger.rows.set(record.data.id, record);
    ledger.last = record;
    ledger.appended.push(record);
  },
  view(ledger, position: SessionHistoryPosition, leafId) {
    const branch = { leafId, contains: position.branchMembership(leafId) };
    const { rows, last, latest } = ledger;
    const onSelectedBranch = (row: PluginEntry<RunInfo>) =>
      rows.get(row.data.id) === row && onBranch(row, branch);
    if (
      position.branchAnchor(ledger.sequence, leafId) !== ledger.leafId ||
      (latest !== undefined && !onSelectedBranch(latest))
    ) {
      delete ledger.latest;
      for (const row of rows.values()) if (onBranch(row, branch)) ledger.latest = row;
    } else {
      for (const row of ledger.appended) if (onSelectedBranch(row)) ledger.latest = row;
    }
    ledger.leafId = leafId;
    ledger.sequence = position.sequence;
    ledger.appended.length = 0;
    return {
      latest: ledger.latest?.data,
      unfinished: last && isRunning(last.data) ? last.data : undefined,
      settlement(id: string) {
        const run = rows.get(id)?.data;
        if (run && !isRunning(run)) return run;
      },
      settlements(branch?: Branch) {
        return [...rows.values()].filter((record) => onBranch(record, branch));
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
