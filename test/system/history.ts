import type { RunSubmission } from '@mini-harness/conversation-submission';
import type { SessionLogPort, PluginRecord } from '@mini-harness/session-log';
import type { PreparedMessage, MessageOrigin } from '@mini-harness/input/shared';
import type { NativeAssistantMessage, NativeUserMessage } from '@mini-harness/llm';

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
