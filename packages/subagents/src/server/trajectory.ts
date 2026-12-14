import { isUserRecord, transcriptMessage } from '@mini-harness/conversation/transcript';
import { deliveredToolResult } from '@mini-harness/conversation/model-context';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import type { ToolExecutionFact } from '@mini-harness/tools';

/** One answer is bounded in code, whatever the caller asks for. */
export const trajectoryLimits = { steps: 8, maxSteps: 20, text: 200 };

export type TrajectoryStep =
  | { kind: 'input'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'reasoning'; text: string }
  | { kind: 'tool-call'; tool: string; arguments: string }
  | {
      kind: 'tool-result';
      tool: string;
      state: ToolExecutionFact['state'];
      text?: string;
      elapsedMs?: number;
    };

const clip = (text: string) =>
  text.length > trajectoryLimits.text ? text.slice(0, trajectoryLimits.text) : text;

/** Reduce committed facts, independently of the installed UI presentation plugins. */
export function trajectorySteps(log: SessionLogReader, partial: string, limit: number): TrajectoryStep[] {
  const steps: TrajectoryStep[] = [];
  for (const entry of log.branch()) {
    const data = transcriptMessage(entry);
    if (isUserRecord(data)) {
      steps.push({ kind: 'input', text: clip(data.presentation.userText) });
      continue;
    }
    if (data?.message.role === 'assistant') {
      for (const part of data.message.content) {
        if (part.type === 'text' && part.text) steps.push({ kind: 'text', text: clip(part.text) });
        else if (part.type === 'thinking' && part.thinking)
          steps.push({ kind: 'reasoning', text: clip(part.thinking) });
        else if (part.type === 'toolCall')
          steps.push({ kind: 'tool-call', tool: part.name, arguments: clip(JSON.stringify(part.arguments)) });
      }
      continue;
    }
    const result = deliveredToolResult(log, entry);
    if (!result) continue;
    const { fact, message } = result;
    const text = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ');
    steps.push({
      kind: 'tool-result',
      tool: fact.toolName,
      state: fact.state,
      ...(text ? { text: clip(text) } : {}),
      ...(fact.elapsedMs === undefined ? {} : { elapsedMs: fact.elapsedMs }),
    });
  }
  if (partial) steps.push({ kind: 'text', text: clip(partial) });
  return steps.slice(-limit);
}
