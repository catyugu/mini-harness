import type { Context } from 'mini-harness/cordis';
import type { RunSubmission } from '@mini-harness/conversation-execution/api';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { RunHistoryEntry, StreamEvent } from '@mini-harness/conversation-execution/stream';
import { toolRecordOwner, type ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import type { SessionLogPort } from '@mini-harness/sessions/records';
import type { InputSource } from '@mini-harness/input/message';

export async function sendRun(
  { harnessConversationExecution: execution }: Pick<Context, 'harnessConversationExecution'>,
  id: string,
  message: string,
  emit?: (event: StreamEvent) => void,
  { source = 'user', ...options }: Omit<RunSubmission, 'message'> & { source?: InputSource } = {},
) {
  for (let current = execution.currentRun(id); current; current = execution.currentRun(id))
    await current.result.catch(() => {});
  execution.send(id, { message, origin: { source }, ...options });
  const task = execution.currentRun(id);
  if (!task) throw new Error('No active run after accepting input');
  const stop = emit && execution.watch(id, task.id, 0, emit);
  try {
    await task.result;
    return execution.result(id, task.id)?.answer ?? '';
  } finally {
    stop?.();
  }
}

export function conversationHistory(ctx: Pick<Context, 'harnessConversationExecution'>, id: string) {
  return ctx.harnessConversationExecution.snapshot(id);
}

export function toolRecords(entries: readonly RunHistoryEntry[]) {
  return entries.flatMap((entry) =>
    entry.type === 'record' && entry.plugin === toolRecordOwner
      ? [{ ...entry, content: entry.content as ToolDisplay }]
      : [],
  );
}

export function activeRunCount(ctx: Pick<Context, 'harnessConversationExecution' | 'harnessSessions'>) {
  return ctx.harnessSessions.list().filter(({ id }) => ctx.harnessConversationExecution.currentRun(id))
    .length;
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
  item: Pick<RunSubmission, 'origin'> & {
    modelOptions?: ModelOptions;
    id: string;
    mode: NonNullable<RunSubmission['mode']>;
    text: string;
    images: [];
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
        modelOptions: item.modelOptions ?? {},
        origin: item.origin ?? { source: 'user' },
        original: { userText: item.text, attachments: [] },
      },
    },
  });
}
