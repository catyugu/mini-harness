import type { Context } from 'mini-harness/cordis';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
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

export interface RevisionSubmission {
  input: PreparedInput;
  revision: { parentId: string | null; expectedLeafId: string | null };
}

const prepareUnchanged: PrepareDelivery = async ({ text, images }) => ({
  content: [{ type: 'text', text }, ...images],
});

/** Bind submissions to the strategy call, including its cancellation cleanup. */
export async function withExecutionInput(
  ctx: Context,
  log: SessionLogPort,
  task: TaskContext,
  emit: (event: RunStreamEvent) => void,
  execute: (input: RunExecutionInput) => Promise<void>,
  inputRestriction: () => string | undefined,
  revision?: RevisionSubmission,
): Promise<void> {
  const submissions = new AbortController();
  const signal = AbortSignal.any([submissions.signal, task.signal]);
  const assertActive = () => submissions.signal.throwIfAborted();
  let pendingRevision = revision;
  const inbox = new Inbox(log);

  function waitForInput() {
    signal.throwIfAborted();
    if (!inputRestriction()) return;
    return new Promise<void>((resolve, reject) => {
      const unlisten = ctx.on('conversation/input-restriction-changed', (sessionId) => {
        if (sessionId !== log.sessionId || inputRestriction()) return;
        cleanup();
        resolve();
      });
      const abort = () => {
        cleanup();
        reject(signal.reason);
      };
      function cleanup() {
        unlisten();
        signal.removeEventListener('abort', abort);
      }
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  function commit(
    { origin, original, images, model: requestedModel }: PreparedInput,
    content: NativeUserMessage['content'],
    selection?: ResolvedModelOptions,
    messageId?: string,
    edit?: RevisionSubmission['revision'],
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
      messageId,
      origin,
    });
    const entry = edit ? log.appendAt(event, edit.parentId, edit.expectedLeafId) : log.append(event);
    void ctx
      .parallel(scopeTarget(ctx), 'runs/input-accepted', {
        sessionId: log.sessionId,
        inputEntryId: entry.id,
        source: origin.source,
        requestedModel,
        model: selection?.model,
      })
      .catch((error) =>
        ctx.logger.warn(
          error instanceof AggregateError ? error.errors.map(String).join('\n') : String(error),
        ),
      );
  }
  const input: RunExecutionInput = {
    task,
    revisionParentId: revision?.revision.parentId,
    checkSteering(validate) {
      signal.throwIfAborted();
      return !inputRestriction() && inbox.findValidSteering(task.id, validate);
    },
    async deliver({ mode, prepare = prepareUnchanged } = {}) {
      signal.throwIfAborted();
      if (pendingRevision) {
        if (mode) throw new Error('Deliver the revision before draining the Inbox');
        const submission = pendingRevision;
        const { input, revision } = submission;
        for (let block = waitForInput(); block; block = waitForInput()) await block;
        const { content, selection } = await prepare(input);
        for (let block = waitForInput(); block; block = waitForInput()) await block;
        if (pendingRevision !== submission) throw new Error('Revision was already delivered');
        assertNoPendingInput(log);
        commit(input, content, selection, undefined, revision);
        pendingRevision = undefined;
        return input;
      }
      return inbox.deliver(
        task.id,
        mode,
        waitForInput,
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
