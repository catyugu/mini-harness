import { isDeepStrictEqual } from 'node:util';
import type { ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { messageRecord } from './transcript.ts';
import type { TaskContext } from '@mini-harness/tasks/api';
import type { PrepareDelivery, PreparedInput, RunExecutionInput } from './execution-api.ts';
import { assertNoPendingInput, Inbox } from './inbox.ts';
import type { RunStreamEvent } from './shared/stream.ts';
import { acceptToolResult } from './tool-journal.ts';

export interface PreparedRevision {
  input: PreparedInput;
  parentId: string | null;
  expectedLeafId: string | null;
}

const prepareUnchanged: PrepareDelivery = async ({ text, images }) => ({
  content: [{ type: 'text', text }, ...images],
});

/** Bind submissions to the strategy call, including its cancellation cleanup. */
export async function withExecutionInput(
  log: SessionLogPort,
  task: TaskContext,
  emit: (event: RunStreamEvent) => void,
  execute: (input: RunExecutionInput) => Promise<void>,
  revision?: PreparedRevision,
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
    if (edit) log.appendAt(event, edit.parentId, edit.expectedLeafId);
    else log.append(event);
  }
  const input: RunExecutionInput = {
    task,
    revisionParentId: revision?.parentId,
    checkSteering(validate) {
      signal.throwIfAborted();
      return inbox.findValidSteering(validate);
    },
    async deliver({ mode, prepare = prepareUnchanged } = {}) {
      signal.throwIfAborted();
      if (pendingRevision) {
        if (mode) throw new Error('Deliver the revision before draining pending input');
        const edit = pendingRevision;
        const { content, selection } = await prepare(edit.input);
        if (pendingRevision !== edit) throw new Error('Revision was already delivered');
        assertNoPendingInput(log);
        commit(edit.input, content, selection, undefined, edit);
        pendingRevision = undefined;
        return edit.input;
      }
      return inbox.deliver(
        mode,
        signal,
        (item) => prepare(item, item.mode),
        (item, { content, selection }) => commit(item, content, selection, item.id),
      );
    },
    assistant(message, displays) {
      assertActive();
      log.append({ ...messageRecord({ message, runId: task.id }), displays });
    },
    toolResult(result) {
      assertActive();
      if ('executionId' in result)
        acceptToolResult(log, task.id, result.executionId, result.content, result.state);
      else log.append(messageRecord({ message: result, runId: task.id }));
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
