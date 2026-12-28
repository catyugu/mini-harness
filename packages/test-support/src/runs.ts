import assert from 'node:assert/strict';
import type { Context } from '@mini-harness/cordis';
import type { RunSubmission } from '@mini-harness/conversation-submission';
import type { RunHistoryEntry, StreamEvent, SessionDelta } from '@mini-harness/conversation-stream';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/tool-presentation/shared';
import { selectTool } from './tools.ts';
import type { ToolResult } from '@mini-harness/tools';
import type { InputSource } from '@mini-harness/input/shared';

export function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, release: () => resolve() };
}

export async function sendRun(
  { harnessConversation: execution }: Pick<Context, 'harnessConversation'>,
  id: string,
  message: string,
  emit?: (event: StreamEvent) => void,
  { source = 'user', ...options }: Omit<RunSubmission, 'message'> & { source?: InputSource } = {},
) {
  for (let current = execution.currentRun(id); current; current = execution.currentRun(id))
    await current.result.catch(() => {});
  const baseline = execution.snapshot(id);
  execution.send(id, { message, origin: { source }, ...options });
  const task = execution.currentRun(id);
  if (!task) throw new Error('No active run after accepting input');
  const stop = emit && execution.watch(id, baseline.sequence, baseline.epoch, emit);
  try {
    await task.result;
    return execution.result(id, task.id)?.answer ?? '';
  } finally {
    stop?.();
  }
}

export function conversationHistory(ctx: Pick<Context, 'harnessConversation'>, id: string) {
  return ctx.harnessConversation.history(id);
}

export function sessionTools(ctx: Context, id: string) {
  const tools = ctx.harnessProfileScopes.context(`session:${id}`).get('harnessTools');
  assert.ok(tools);
  return tools.list(id);
}

export function sessionTool(ctx: Context, id: string, name: string) {
  return selectTool(sessionTools(ctx, id), name);
}

export function toolRecords(entries: readonly RunHistoryEntry[]) {
  return entries.flatMap((entry) =>
    entry.type === 'record' && entry.plugin === toolRecordOwner
      ? [{ ...entry, content: entry.content as ToolDisplay }]
      : [],
  );
}

export function toolJson(result: Pick<ToolResult, 'content'>) {
  const part = result.content[0];
  if (part?.type !== 'text') throw new Error('Expected JSON tool output');
  return JSON.parse(part.text);
}

export function activeRunCount(ctx: Pick<Context, 'harnessConversation' | 'harnessSessions'>) {
  return ctx.harnessSessions.list().filter(({ id }) => ctx.harnessConversation.currentRun(id)).length;
}

export async function readEventsUntil(response: Response, complete: (event: SessionDelta) => boolean) {
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events: SessionDelta[] = [];
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      assert.equal(done, false, 'Session stream ended before the expected event');
      buffer += decoder.decode(value, { stream: true });
      for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line) as SessionDelta;
        events.push(event);
        if (complete(event)) return events;
      }
    }
  } finally {
    await reader.cancel();
  }
}
