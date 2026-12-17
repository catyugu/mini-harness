import { branchEntry } from '@mini-harness/session-projection';
import type { Context } from '@mini-harness/cordis';
import { isTextImageContent, type NativeToolMessage } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/operation-error';
import { waitFor } from '@mini-harness/abort-wait';
import { scopeTarget } from '@mini-harness/scopes';
import type { SessionLogPort } from '@mini-harness/session-log';
import { deliverEvents, toolAcknowledgements } from '@mini-harness/session-event-delivery';
import { messageRecord, toolCall } from '@mini-harness/session-transcript';
import type { TaskContext } from '@mini-harness/tasks';
import type {
  PrepareDelivery,
  PreparedDelivery,
  PreparedInput,
  RunExecutionInput,
} from '@mini-harness/run-execution';
import { assertNoPendingInput, Inbox, type InboxItem } from '@mini-harness/conversation-inbox';
import type { MessageMode } from '@mini-harness/conversation-stream';
import type { SessionReplay } from './events.ts';
import { acceptToolResult, recordToolExecution } from '@mini-harness/tool-journal';

const prepareUnchanged: PrepareDelivery = async ({ text, imageCount }) =>
  imageCount ? 'This execution strategy cannot prepare images' : { content: [{ type: 'text', text }] };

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
      submissions.signal.throwIfAborted();
      const calls = new Set<string>();
      for (const part of message.content) {
        if (part.type !== 'toolCall') continue;
        if (calls.has(part.id) || toolCall(log, task.id, part.id))
          throw new Error('Duplicate tool call: ' + part.id);
        calls.add(part.id);
      }
      replay.commit(log, messageRecord({ message, runId: task.id }), observe);
    },
    bindToolExecution(id, tool) {
      submissions.signal.throwIfAborted();
      const issued = toolCall(log, task.id, id);
      if (!issued || (tool && tool.name !== issued.call.name))
        throw new Error('Tool binding does not match an assistant call: ' + id);
      const { name } = issued.call;
      if (bindings.has(id)) throw new Error('Tool call is already bound: ' + id);
      bindings.add(id);
      const acknowledge = toolAcknowledgements(ctx, tool);
      return async (fact, signal, transform) => {
        submissions.signal.throwIfAborted();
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
          acknowledge,
          pending ? 'pending' : 'accepted',
        );
        if (!pending) return;
        let content: NativeToolMessage['content'];
        let state: 'error' | 'cancelled' | undefined;
        let failure: unknown;
        try {
          content = JSON.parse(JSON.stringify(await transform(fact.content)));
          if (!isTextImageContent(content)) throw new Error('Invalid tool result content');
          signal.throwIfAborted();
        } catch (error) {
          state = signal.aborted ? 'cancelled' : 'error';
          failure = error;
          content = [
            {
              type: 'text',
              text:
                state === 'cancelled'
                  ? 'Tool execution completed, but model delivery was cancelled.'
                  : 'Tool execution completed, but the model-visible result transformation failed.',
            },
          ];
        }
        submissions.signal.throwIfAborted();
        acceptToolResult(log, task.id, executionId, content, state);
        if (state === 'error')
          throw new Error('Could not transform the result of ' + name, { cause: failure });
      };
    },
    emit(event) {
      submissions.signal.throwIfAborted();
      replay.publish(event);
    },
  };
  try {
    await execute(input);
  } finally {
    submissions.abort(new Error('Execution strategy has finished'));
  }
}
