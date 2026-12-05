import { originalMessage } from './tool-journal.ts';
import { displayMessage } from './message-view.ts';
import { transcriptMessage } from './transcript.ts';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { isRunning, type RunHistoryEntry } from './shared/run-state.ts';

import type { runRecords } from './run-records.ts';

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
  let model: ModelChoice | undefined, thinkingLevel: ThinkingLevel | undefined;
  let index = 0;
  let runId: string | undefined;
  function advance(before: number) {
    for (; records[index] && records[index].seq < before; index++) {
      const { parentId, data: run } = records[index];
      runId = isRunning(run) ? run.id : undefined;
      const { id, state, error, createdAt, finishedAt } = run;
      if (
        (parentId === null || branchIds.has(parentId)) &&
        (state === 'failed' || state === 'cancelled' || state === 'interrupted')
      )
        timeline.push({ type: 'termination', id, state, error, createdAt, finishedAt });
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
