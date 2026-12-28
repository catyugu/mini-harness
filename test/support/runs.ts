import assert from 'node:assert/strict';
import type { Context } from '@mini-harness/cordis';
import type { RunSubmission } from '@mini-harness/conversation-submission';
import type { RunHistoryEntry, StreamEvent, SessionDelta } from '@mini-harness/conversation-stream';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/tool-presentation/shared';
import type { SessionLogPort, PluginRecord } from '@mini-harness/session-log';
import { selectTool } from '@mini-harness/test-support';
import type { ToolResult } from '@mini-harness/tools';
import type { InputSource, MessageOrigin, PreparedMessage } from '@mini-harness/input/shared';
import type { NativeAssistantMessage, NativeUserMessage } from '@mini-harness/llm';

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

/** Historical log fixture: seed an already persisted message without starting an execution. */
export function historicalMessage(
  data: { runId: string } & (
    | { message: NativeAssistantMessage; presentation?: never; origin?: never }
    | { message: NativeUserMessage; presentation: PreparedMessage; origin: MessageOrigin }
  ),
): PluginRecord {
  return {
    type: 'plugin-record',
    namespace: 'conversation/message',
    data: {
      runId: data.runId,
      message: data.message,
      ...(data.presentation ? { presentation: data.presentation, origin: data.origin } : {}),
    },
  };
}

export function seedRunningRun(log: SessionLogPort, sessionId: string) {
  log.append({
    type: 'plugin-record',
    namespace: 'runs/history',
    category: 'execution',
    key: 'fixture-run',
    data: {
      id: 'fixture-run',
      inputEntryId: null,
      sessionId,
      state: 'running',
      sequence: 1,
      createdAt: new Date().toISOString(),
    },
  });
}

export function seedInboxPause(log: SessionLogPort) {
  log.append({
    type: 'plugin-record',
    category: 'execution',
    namespace: 'runs/inbox',
    data: { type: 'pause' },
  });
}

/** Seed a durable input without admitting a task, to exercise replay and delivery. */
export function seedInbox(
  log: SessionLogPort,
  item: Pick<RunSubmission, 'origin' | 'model' | 'thinkingLevel'> & {
    id: string;
    mode: NonNullable<RunSubmission['mode']>;
    text: string;
  },
) {
  log.append({
    type: 'plugin-record',
    category: 'execution',
    namespace: 'runs/inbox',
    data: {
      type: 'enqueue',
      item: {
        ...item,
        origin: item.origin ?? { source: 'user' },
        original: { userText: item.text },
        imageCount: 0,
      },
    },
  });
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
