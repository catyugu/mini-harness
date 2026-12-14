import { branchEntry } from '@mini-harness/sessions/projection';
import type { Context } from '@mini-harness/cordis';
import { isTextImageContent, type NativeToolMessage } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor } from '@mini-harness/platform/wait';
import { scopeTarget } from '@mini-harness/scopes';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { deliverEvents, toolAcknowledgements } from './session-events.ts';
import { messageRecord, toolCall } from './transcript.ts';
import type { TaskContext } from '@mini-harness/tasks';
import type { PrepareDelivery, PreparedDelivery, PreparedInput, RunExecutionInput } from './execution-api.ts';
import { assertNoPendingInput, Inbox, type InboxItem } from './inbox.ts';
import type { MessageMode } from './shared/stream.ts';
import type { SessionReplay } from './events.ts';
import { acceptToolResult, recordToolExecution } from './tool-journal.ts';

const prepareUnchanged: PrepareDelivery = async ({ text, images }) => ({
  content: [{ type: 'text', text }, ...images],
});

/** Bind submissions to the strategy call, including its cancellation cleanup. */
export async function withExecutionInput(
  ctx: Context,
  log: SessionLogPort,
  task: TaskContext,
  replay: SessionReplay,
  execute: (input: RunExecutionInput) => Promise<void>,
  inputRestriction: () => string | undefined,
): Promise<void> {
  const submissions = new AbortController();
  const signal = AbortSignal.any([submissions.signal, task.signal]);
  const assertActive = () => submissions.signal.throwIfAborted();
  let starting = true;
  const inbox = new Inbox(log);
  const bindings = new Set<string>();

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
    { origin, original, model: requestedModel }: PreparedInput,
    { content, selection }: PreparedDelivery,
    messageId: string,
    edit?: InboxItem['revision'],
  ) {
    const message = { role: 'user', content, timestamp: Date.now() } as const;
    const event = messageRecord({
      message,
      runId: task.id,
      presentation: original,
      ...(selection ? { selection } : {}),
      messageId,
      origin,
    });
    if (edit && !(edit.expectedLeafId === null || branchEntry(log, edit.expectedLeafId)))
      throw new Error('Conversation branch changed before revision was committed');
    const entry = edit ? log.appendAt(event, edit.parentId, log.leafId) : log.append(event);
    if (edit) inbox.resume();
    void ctx
      .parallel(scopeTarget(ctx), 'conversation/input-delivered', {
        sessionId: log.sessionId,
        messageId,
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
  async function deliver(mode: Exclude<MessageMode, 'queue'> | undefined, prepare: PrepareDelivery) {
    signal.throwIfAborted();
    let failure: Error | undefined;
    for (;;) {
      const item = inbox.next(mode);
      if (!item) break;
      const outcome = await atDelivery(async () => {
        if (inbox.next(mode)?.id !== item.id) return;
        try {
          const value = await prepare(item, {
            mode: item.mode,
            leafId: item.revision ? item.revision.parentId : log.leafId,
          });
          if (typeof value === 'string') throw new DomainError('invalid_input', value);
          return { kind: 'prepared', value } as const;
        } catch (error) {
          return { kind: 'failed', error } as const;
        }
      });
      if (!outcome) continue;
      const delivered = await atDelivery(() => {
        if (inbox.next(mode)?.id !== item.id) return;
        try {
          if (outcome.kind === 'failed') throw outcome.error;
          if (item.revision) assertNoPendingInput(log, item.id);
          commit(item, outcome.value, item.id, item.revision);
          return item;
        } catch (error) {
          failure = error instanceof Error ? error : new Error(String(error));
          inbox.fail(item, task.id, failure.message);
          if (item.revision) throw failure;
        }
      });
      if (delivered) return delivered;
    }
    if (!mode && failure) throw failure;
  }
  const input: RunExecutionInput = {
    task,
    async advance({ prepare = prepareUnchanged, selectEvents } = {}) {
      signal.throwIfAborted();
      let received = false;
      if (starting) {
        starting = false;
        const first = await deliver(undefined, prepare);
        received = Boolean(first);
        if (!first?.revision) while (await deliver('interrupt', prepare)) received = true;
      }
      while (await deliver('steer', prepare)) received = true;
      const events = selectEvents && (await atDelivery(() => deliverEvents(log, task.id, selectEvents)));
      return received || events === true;
    },
    assistant(message, observe) {
      assertActive();
      const calls = new Set<string>();
      for (const part of message.content) {
        if (part.type !== 'toolCall') continue;
        if (calls.has(part.id) || toolCall(log, task.id, part.id))
          throw new Error('Duplicate tool call: ' + part.id);
        calls.add(part.id);
      }
      replay.commit(log, messageRecord({ message, runId: task.id }), observe);
    },
    bindToolExecution({ id, name }, tool) {
      assertActive();
      const issued = toolCall(log, task.id, id);
      if (!issued || issued.call.name !== name || (tool && tool.name !== name))
        throw new Error('Tool binding does not match an assistant call: ' + id);
      const key = JSON.stringify([issued.entry.id, id]);
      if (bindings.has(key)) throw new Error('Tool call is already bound: ' + id);
      bindings.add(key);
      const acknowledge = toolAcknowledgements(ctx, tool);
      return async (fact, signal, transform) => {
        assertActive();
        if (
          toolCall(log, task.id, id)?.entry.id !== issued.entry.id ||
          fact.toolCallId !== id ||
          fact.toolName !== name ||
          (!tool && fact.state === 'finished')
        )
          throw new Error('Tool settlement does not match an unsettled bound call: ' + id);
        const pending = transform && fact.state === 'finished';
        const { id: executionId } = recordToolExecution(
          log,
          task.id,
          fact,
          issued.entry.id,
          () => acknowledge({ sessionId: log.sessionId, runId: task.id, leafId: log.leafId }, fact),
          pending ? 'pending' : 'accepted',
        );
        if (!pending) return;
        let content: NativeToolMessage['content'];
        try {
          content = JSON.parse(JSON.stringify(await transform(fact.content)));
          if (!isTextImageContent(content)) throw new Error('Invalid tool result content');
          signal.throwIfAborted();
        } catch (error) {
          assertActive();
          acceptToolResult(
            log,
            task.id,
            executionId,
            [
              {
                type: 'text',
                text: signal.aborted
                  ? 'Tool execution completed, but model delivery was cancelled.'
                  : 'Tool execution completed, but the model-visible result transformation failed.',
              },
            ],
            signal.aborted ? 'cancelled' : 'error',
          );
          if (!signal.aborted) throw new Error('Could not transform the result of ' + name, { cause: error });
          return;
        }
        assertActive();
        acceptToolResult(log, task.id, executionId, content);
      };
    },
    emit(event) {
      assertActive();
      replay.publish(event);
    },
  };
  try {
    await execute(input);
  } finally {
    submissions.abort(new Error('Execution strategy has finished'));
  }
}
