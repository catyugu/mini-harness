import type { Context } from 'mini-harness/cordis';
import { waitFor } from '@mini-harness/platform/wait';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import { isDeepStrictEqual } from 'node:util';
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

  async function atDelivery<T>(apply: () => T) {
    for (;;) {
      signal.throwIfAborted();
      // Check the restriction and write to the log in the same turn.
      if (!inputRestriction()) return apply();
      const { promise, resolve } = Promise.withResolvers<void>();
      const unlisten = ctx.on('conversation/input-restriction-changed', (id) => {
        if (id === log.sessionId) resolve();
      });
      try {
        await waitFor(promise, signal);
      } finally {
        unlisten();
      }
    }
  }

  function commit(
    { origin, original, images, model: requestedModel }: PreparedInput,
    { content, selection }: Awaited<ReturnType<PrepareDelivery>>,
    messageId?: string,
    edit?: RevisionSubmission['revision'],
  ) {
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
      ...(selection ? { selection } : {}),
      ...(messageId === undefined ? {} : { messageId }),
      origin,
    });
    const entry = edit ? log.appendAt(event, edit.parentId, edit.expectedLeafId) : log.append(event);
    void ctx
      .parallel(scopeTarget(ctx), 'runs/input-accepted', {
        sessionId: log.sessionId,
        inputEntryId: entry.id,
        source: origin.source,
        ...(requestedModel ? { requestedModel } : {}),
        ...(selection ? { model: selection.model } : {}),
      })
      .catch((error) =>
        ctx.logger.warn(
          error instanceof AggregateError ? error.errors.map(String).join('\n') : String(error),
        ),
      );
  }
  const input: RunExecutionInput = {
    task,
    ...(revision ? { revisionParentId: revision.revision.parentId } : {}),
    checkSteering(validate) {
      signal.throwIfAborted();
      return !inputRestriction() && inbox.findValidSteering(task.id, validate);
    },
    async deliver({ mode, prepare = prepareUnchanged } = {}) {
      signal.throwIfAborted();
      let failure: Error | undefined;
      for (;;) {
        const revision = pendingRevision;
        if (revision && mode) throw new Error('Deliver the revision before draining the Inbox');
        const item = revision ? undefined : inbox.next(mode);
        const input = revision?.input ?? item;
        if (!input) break;
        const outcome = await atDelivery(async () => {
          if (item && inbox.next(mode)?.id !== item.id) return;
          try {
            return { kind: 'prepared', value: await prepare(input, item?.mode) } as const;
          } catch (error) {
            return { kind: 'failed', error } as const;
          }
        });
        if (!outcome) continue;
        const delivered = await atDelivery(() => {
          if (outcome.kind === 'failed') {
            if (!item) throw outcome.error;
            failure = outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error));
            inbox.fail(item, task.id, failure);
            return;
          }
          if (revision) {
            if (pendingRevision !== revision) throw new Error('Revision was already delivered');
            assertNoPendingInput(log);
          } else if (inbox.next(mode)?.id !== item?.id) return;
          commit(input, outcome.value, item?.id, revision?.revision);
          pendingRevision = undefined;
          return input;
        });
        if (delivered) return delivered;
      }
      if (!mode && failure) throw failure;
    },
    assistant(message, displays) {
      assertActive();
      log.append({ ...messageRecord({ message, runId: task.id }), ...(displays ? { displays } : {}) });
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
