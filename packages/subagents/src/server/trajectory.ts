import { isViewMessage } from '@mini-harness/conversation-execution/message';
import type { RunProjection } from '@mini-harness/conversation-execution/stream';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/tool-record';

/** One answer is bounded in code, whatever the caller asks for. */
export const trajectoryLimits = { steps: 8, maxSteps: 20, text: 200 };

export type TrajectoryStep =
  | { kind: 'input'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool-call'; tool: string; arguments: string }
  | { kind: 'tool-result'; tool: string; state: ToolDisplay['state']; text?: string; elapsedMs?: number };

const clip = (text: string) =>
  text.length > trajectoryLimits.text ? text.slice(0, trajectoryLimits.text) : text;

function toolResult({ name, state, content, elapsedMs }: ToolDisplay): TrajectoryStep {
  const text = (content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ');
  return {
    kind: 'tool-result',
    tool: name,
    state,
    ...(text ? { text: clip(text) } : {}),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  };
}

/** Reduce a projection to the last `limit` steps, with every text and argument clipped. */
export function trajectorySteps(
  { timeline, records, partial }: RunProjection,
  limit: number,
): TrajectoryStep[] {
  const steps: TrajectoryStep[] = [];
  for (const entry of timeline) {
    if (isViewMessage(entry)) {
      if (entry.role === 'user') {
        steps.push({ kind: 'input', text: clip(entry.text) });
        continue;
      }
      for (const part of entry.content) {
        if (part.type === 'text' && part.text) steps.push({ kind: 'text', text: clip(part.text) });
        else if (part.type === 'thinking' && part.thinking)
          steps.push({ kind: 'reasoning', text: clip(part.thinking) });
        else if (part.type === 'toolCall')
          steps.push({
            kind: 'tool-call',
            tool: part.name,
            arguments: clip(JSON.stringify(part.arguments)),
          });
      }
      continue;
    }
    if (entry.type === 'record' && entry.plugin === toolRecordOwner)
      steps.push(toolResult(entry.content as ToolDisplay));
  }
  for (const record of records)
    if (record.plugin === toolRecordOwner) steps.push(toolResult(record.content as ToolDisplay));
  if (partial) steps.push({ kind: 'text', text: clip(partial) });
  return steps.slice(-limit);
}
