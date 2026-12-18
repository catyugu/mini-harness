import {
  defineProjection,
  recordIn,
  type PluginEntry,
  type SessionEntry,
  type SessionHistoryPosition,
  type SessionLogPort,
} from '@mini-harness/session-log';
import type { Sessions } from '@mini-harness/sessions';
import { transcriptMessage } from '@mini-harness/session-transcript';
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

// Physical overwrites are independent of the latest Run eligible on the selected branch.
export const runHistory = defineProjection({
  source: 'log',
  initial: () => ({
    rows: new Map<string, PluginEntry<RunInfo>>(),
    last: undefined as PluginEntry<RunInfo> | undefined,
  }),
  apply(ledger, entry) {
    const record = recordIn<RunInfo>(entry, runNamespace);
    if (!record) return;
    ledger.rows.delete(record.data.id);
    ledger.rows.set(record.data.id, record);
    ledger.last = record;
  },
  view(
    { rows, last },
    position: SessionHistoryPosition,
    leafId,
    appended,
    previous?: { latest: RunInfo | undefined },
  ) {
    const branch = { leafId, contains: position.branchMembership(leafId) };
    function latest(entries: Iterable<SessionEntry>) {
      let result: PluginEntry<RunInfo> | undefined;
      for (const entry of entries) {
        const row = recordIn<RunInfo>(entry, runNamespace);
        if (row && rows.get(row.data.id) === row && onBranch(row, branch)) result = row;
      }
      return result;
    }
    const candidate = previous?.latest && rows.get(previous.latest.id);
    const retained = candidate?.data === previous?.latest && candidate && onBranch(candidate, branch);
    const current =
      latest(appended) ??
      (retained ? candidate : previous && !previous.latest ? undefined : latest(rows.values()));
    return {
      latest: current?.data,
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

export function runAnswer(sessions: Sessions, run: RunInfo): string | undefined {
  if (run.state !== 'completed' || !run.assistantEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.assistantEntryId))?.message;
  if (message?.role === 'assistant') return deliveredAnswer(message.content);
}

export function recordRun(log: SessionLogPort, run: RunInfo) {
  log.append({
    type: 'plugin-record',
    namespace: runNamespace,
    category: 'execution',
    key: run.id,
    data: run,
  });
}
