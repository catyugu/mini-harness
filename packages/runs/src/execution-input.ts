import { isDeepStrictEqual } from 'node:util';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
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

/** Bind strategy input and output to the conversation log. */
export function executionInput(
  log: SessionLogPort,
  task: TaskContext,
  emit: (event: RunStreamEvent) => void,
  revision?: PreparedRevision,
): RunExecutionInput {
  const { signal } = task;
  let pendingRevision = revision;
  const inbox = new Inbox(log);
  function commit(
    { origin, original, images }: PreparedInput,
    content: NativeUserMessage['content'],
    selection?: ResolvedModelOptions,
    inboxId?: string,
    edit?: PreparedRevision,
  ) {
    signal.throwIfAborted();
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
    if (edit) log.fork(event, edit.parentId, edit.expectedLeafId);
    else log.append(event);
  }
  return {
    task,
    revisionParentId: revision?.parentId,
    hasSteering: (validate) => inbox.hasValid('steer', validate),
    async deliver(modes, prepare = async (item) => ({ content: inputContent(item) }), requireInput) {
      if (pendingRevision) {
        const edit = pendingRevision;
        const { content, selection } = await prepare(edit.input);
        if (pendingRevision !== edit) throw new Error('Revision was already delivered');
        commit(edit.input, content, selection, undefined, edit);
        pendingRevision = undefined;
        return edit.input;
      }
      return inbox.deliver(
        modes,
        signal,
        prepare,
        (item, { content, selection }) => commit(item, content, selection, item.id),
        requireInput,
      );
    },
    assistant(message, displays) {
      log.append({ ...messageRecord({ message }), displays });
    },
    toolResult(message, executionId) {
      if (executionId) acceptToolResult(log, executionId, message.content);
      else log.append(messageRecord({ message }));
    },
    emit,
  };
}
