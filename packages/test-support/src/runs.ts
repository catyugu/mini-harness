import assert from 'node:assert/strict';
import type { Context } from '@mini-harness/cordis';
import type { RunSubmission } from '@mini-harness/conversation-submission';
import type { StreamEvent, SessionDelta } from '@mini-harness/conversation-stream';
import { selectTool } from './tools.ts';
import type { InputSource } from '@mini-harness/input/shared';

export async function sendRun(
  { harnessConversation: execution }: Context,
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

export function sessionTools(ctx: Context, id: string) {
  const tools = ctx.harnessProfileScopes.context(`session:${id}`).get('harnessTools');
  assert.ok(tools);
  return tools.list(id);
}

export function sessionTool(ctx: Context, id: string, name: string) {
  return selectTool(sessionTools(ctx, id), name);
}

export function activeRunCount(ctx: Context) {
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
