import type { Context } from 'mini-harness/cordis';
import type { RunSubmission } from '@mini-harness/runs/api';
import type { StreamEvent } from '@mini-harness/runs/stream';
import type { SessionLogPort } from '@mini-harness/sessions/records';
import type { InputSource } from '@mini-harness/input/message';

export async function sendRun(
  {
    harnessRuns: runs,
    harnessConversationExecution: execution,
  }: Pick<Context, 'harnessRuns' | 'harnessConversationExecution'>,
  id: string,
  message: string,
  emit?: (event: StreamEvent) => void,
  { source = 'user', ...options }: Omit<RunSubmission, 'message'> & { source?: InputSource } = {},
) {
  for (let current = runs.current(id); current; current = runs.current(id))
    await current.result.catch(() => {});
  const receipt = execution.send(id, { message, origin: { source }, ...options });
  const task = runs.current(id);
  if (!task || task.id !== receipt.taskId) throw new Error('No active run for accepted input');
  const stop = emit && execution.watch(id, task.id, 0, emit);
  try {
    return (await task.result) as string;
  } finally {
    stop?.();
  }
}

export function activeRunCount(ctx: Pick<Context, 'harnessRuns' | 'harnessSessions'>) {
  return ctx.harnessSessions.list().filter(({ id }) => ctx.harnessRuns.current(id)).length;
}

/** Seed a durable input without admitting a task, to exercise replay and delivery. */
export function seedInbox(
  log: SessionLogPort,
  item: Pick<RunSubmission, 'origin' | 'model' | 'thinkingLevel'> & {
    id: string;
    mode: NonNullable<RunSubmission['mode']>;
    text: string;
    images: [];
  },
) {
  log.append({
    type: 'plugin-record',
    scope: 'session',
    namespace: 'runs/inbox',
    data: {
      type: 'enqueue',
      item: {
        ...item,
        origin: item.origin ?? { source: 'plugin' },
        original: { userText: item.text, attachments: [] },
      },
    },
  });
}
