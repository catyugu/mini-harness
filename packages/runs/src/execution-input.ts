import { isDeepStrictEqual } from 'node:util';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { displayMessage } from './message-view.ts';
import { messageRecord } from './transcript.ts';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { PreparedInput, RunExecutionInput } from './execution-api.ts';
import { Inbox } from './inbox.ts';
import type { RunStreamEvent } from './shared/stream.ts';
import { acceptToolResult } from './tool-journal.ts';

export interface PreparedRevision {
  input: PreparedInput;
  parentId: string | null;
  expectedLeafId: string | null;
}

const inputContent = ({ text, images }: PreparedInput): NativeUserMessage['content'] => [
  { type: 'text', text },
  ...images,
];

/** A run owns durable message submission and its corresponding replay events. */
export function executionInput(
  log: SessionLogPort,
  task: TaskContext,
  emit: (event: RunStreamEvent) => void,
  revision?: PreparedRevision,
): RunExecutionInput {
  const { id, signal, waitFor } = task;
  const inbox = new Inbox(log);
  function commit(
    { origin, original, images }: PreparedInput,
    content: NativeUserMessage['content'],
    selection?: ResolvedModelOptions,
    inboxId?: string,
  ) {
    signal.throwIfAborted();
    const edit = inboxId === undefined ? revision : undefined;
    const message = { role: 'user', content, timestamp: Date.now() } as const;
    const event = messageRecord({
      message,
      presentation: isDeepStrictEqual(
        images,
        content.filter((part) => part.type === 'image'),
      )
        ? original
        : { ...original, images },
      selection,
      inboxId,
      origin,
    });
    const entry = edit ? log.fork(event, edit.parentId, edit.expectedLeafId) : log.append(event);
    emit({
      type: 'user',
      source: origin.source,
      ...selection,
      revised: Boolean(edit),
      message: displayMessage(entry, message, task.id),
    });
  }
  return {
    signal,
    id,
    waitFor,
    inbox: {
      hasValid: (mode, validate) => inbox.hasValid(mode, validate),
      deliver: (modes, signal, prepare, requireInput) =>
        inbox.deliver<{ content: NativeUserMessage['content']; selection?: ResolvedModelOptions }>(
          modes,
          signal,
          prepare ?? (async (item) => ({ content: inputContent(item) })),
          (item, { content, selection }) => commit(item, content, selection, item.id),
          requireInput,
        ),
    },
    revision: revision && {
      input: revision.input,
      parentId: revision.parentId,
      commit: (content = inputContent(revision.input), selection) =>
        commit(revision.input, content, selection),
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
