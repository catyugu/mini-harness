import type { MessageOrigin } from '@mini-harness/input/message';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { displayMessage } from './message-view.ts';
import { messageRecord } from './transcript.ts';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { PreparedRunInput, RevisionInput, RunExecutionInput } from './execution-api.ts';
import { Inbox } from './inbox.ts';
import type { RunStreamEvent } from './shared/stream.ts';
import { acceptToolResult } from './tool-journal.ts';

/** A run owns durable message submission and its corresponding replay events. */
export function executionInput(
  log: SessionLogPort,
  task: TaskContext,
  signal: AbortSignal,
  emit: (event: RunStreamEvent) => void,
  revision?: RevisionInput,
): RunExecutionInput {
  const inbox = new Inbox(log);
  function commit(prepared: PreparedRunInput, origin: MessageOrigin, inboxId?: string) {
    signal.throwIfAborted();
    const edit = inboxId === undefined ? revision : undefined;
    const message = { role: 'user', content: prepared.content, timestamp: Date.now() } as const;
    const event = messageRecord({
      message,
      presentation: prepared.presentation,
      selection: prepared.selection,
      inboxId,
      origin,
    });
    const entry = edit ? log.fork(event, edit.parentId, edit.expectedLeafId) : log.append(event);
    emit({
      type: 'user',
      source: origin.source,
      ...prepared.selection,
      revised: Boolean(edit),
      message: displayMessage(entry, message, task.id),
    });
  }
  return {
    signal,
    task,
    inbox: {
      hasValid: (mode, validate) => inbox.hasValid(mode, validate),
      deliver: (modes, signal, prepare, requireInput) =>
        inbox.deliver(
          modes,
          signal,
          prepare,
          (item, prepared) => commit(prepared, item.origin ?? { source: 'user' }, item.id),
          requireInput,
        ),
    },
    revision: revision && {
      ...revision,
      commit: (prepared) => commit(prepared, { source: 'user' }),
    },
    assistant(message, displays) {
      const entry = log.append({ ...messageRecord({ message }), displays });
      emit({ type: 'assistant-end', message: displayMessage(entry, message, task.id) });
    },
    toolResult(message, args, executionId) {
      const entry = executionId
        ? acceptToolResult(log, executionId, message.content)
        : log.append(messageRecord({ message }));
      emit({ type: 'tool-end', message: displayMessage(entry, message, task.id, args) });
    },
    emit,
  };
}
