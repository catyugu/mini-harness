import { isDeepStrictEqual } from 'node:util';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { SessionEntry, SessionLogPort } from '@mini-harness/sessions/log-api';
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

/** Bind submissions to the strategy call, including its cancellation cleanup. */
export async function withExecutionInput(
  log: SessionLogPort,
  task: TaskContext,
  emit: (event: RunStreamEvent) => void,
  execute: (input: RunExecutionInput) => Promise<void>,
  revision?: PreparedRevision,
  committed?: (entry: SessionEntry) => void,
): Promise<void> {
  const submissions = new AbortController();
  const signal = AbortSignal.any([submissions.signal, task.signal]);
  const assertActive = () => submissions.signal.throwIfAborted();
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
      runId: task.id,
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
    committed?.(entry);
  }
  const input: RunExecutionInput = {
    task,
    revisionParentId: revision?.parentId,
    hasSteering(validate) {
      assertActive();
      return inbox.hasValid('steer', validate);
    },
    async deliver(modes, prepare = async (item) => ({ content: inputContent(item) }), requireInput) {
      signal.throwIfAborted();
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
      assertActive();
      const entry = log.append({ ...messageRecord({ message, runId: task.id }), displays });
      committed?.(entry);
    },
    toolResult(message, executionId) {
      assertActive();
      if (executionId) acceptToolResult(log, executionId, message.content);
      else log.append(messageRecord({ message }));
    },
    emit(event) {
      assertActive();
      emit(event);
    },
  };
  try {
    await execute(input);
  } finally {
    submissions.abort(new Error('Execution strategy has finished'));
  }
}
