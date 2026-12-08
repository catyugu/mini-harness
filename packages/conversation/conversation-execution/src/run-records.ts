import {
  recordIn,
  type PluginEntry,
  type PluginRecord,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import type { SessionHistoryPosition, Sessions } from '@mini-harness/sessions/records';
import { transcriptMessage } from './transcript.ts';
import { isRunning, type RunRecord } from './shared/stream.ts';

const activePrefix = 'active:';
const settledPrefix = 'settled:';
export const runNamespace = 'runs/history';
export function runRecord(entry: SessionEntry) {
  return recordIn<RunRecord>(runNamespace, entry);
}

export class RunHistory {
  private readonly records = new Map<string, PluginEntry<RunRecord>>();
  private selected: { leafId: string | null; run: RunRecord | undefined } | undefined;

  constructor(records: readonly PluginEntry<RunRecord>[]) {
    for (const record of records) this.remember(record);
  }

  remember(record: PluginEntry<RunRecord>) {
    const {
      id,
      sessionId,
      inputEntryId,
      answerEntryId,
      sequence,
      state,
      createdAt,
      startedAt,
      finishedAt,
      error,
    } = record.data;
    this.records.set(record.key ?? record.id, {
      ...record,
      data: Object.freeze({
        id,
        sessionId,
        inputEntryId,
        answerEntryId,
        sequence,
        state,
        createdAt,
        startedAt,
        finishedAt,
        error,
      }),
    });
    this.selected = undefined;
  }

  unfinished() {
    const last = [...this.records.values()].at(-1)?.data;
    if (last && isRunning(last)) return last;
  }

  settlement(runId: string) {
    return this.records.get(settledPrefix + runId)?.data;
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

  latest(position: SessionHistoryPosition) {
    const { leafId } = position;
    if (this.selected?.leafId === leafId) return this.selected.run;
    let path: Set<string> | undefined;
    const run = this.settlements({
      leafId,
      contains: (id) => (path ??= new Set(position.ancestors())).has(id),
    }).at(-1)?.data;
    this.selected = { leafId, run };
    return run;
  }
}

export function runAnswer(sessions: Sessions, run: RunRecord): string | undefined {
  if (run.state !== 'completed' || !run.answerEntryId) return;
  const message = transcriptMessage(sessions.entry(run.sessionId, run.answerEntryId))?.message;
  if (message?.role === 'assistant')
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
}

function runStateRecord(run: RunRecord): PluginRecord<RunRecord> {
  return {
    type: 'plugin-record',
    namespace: runNamespace,
    category: 'execution',
    key: (isRunning(run) ? activePrefix : settledPrefix) + run.id,
    data: run,
  };
}

export function recordRun(sessions: Sessions, run: RunRecord) {
  sessions.log(run.sessionId).append(runStateRecord(run));
}
