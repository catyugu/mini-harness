import { createHash } from 'node:crypto';
import { TaskPool } from '@mini-harness/tasks/api';
import type { Context } from 'mini-harness/cordis';
import { isRunning, type RunInfo } from '@mini-harness/conversation-execution/stream';
import { defineTool } from '@mini-harness/tools/api';
import { Type } from 'typebox';
import { DomainError } from '@mini-harness/platform/errors';
import { Delegation, type SubagentPolicy } from './delegation.ts';

const response = (value: unknown) => ({
  state: 'finished' as const,
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});

/** Optional plugin: delegation, scheduling and child-model rules exist only while mounted. */
export function setup(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const policy = () => ctx.fiber.effectiveConfig as unknown as SubagentPolicy;
  const validate = ({ model }: SubagentPolicy) => {
    if (model && !ctx.harnessModels.resolve(model))
      throw new DomainError('invalid_input', 'Unknown child model: ' + model.provider + '/' + model.id);
  };
  // Provider contributions can arrive after setup. The child run resolves the saved default on delivery.
  const pool = new TaskPool(policy().maxParallel);
  const delegation = new Delegation(sessions, execution, policy);
  ctx.on('runs/policy', (id) =>
    ctx.harnessSessions.get(id)?.parentId ? { pool, provider: ctx } : undefined,
  );
  ctx.on('internal/update', (next) => {
    const config = next as unknown as SubagentPolicy;
    validate(config);
    pool.limit = config.maxParallel;
  });
  const tool = (id: string) =>
    defineTool({
      name: 'delegate',
      label: 'Delegate',
      description:
        'Start a child agent asynchronously. Returns its session ID and task ID immediately; the child continues independently. Use subagent_control with its session ID to inspect, await or stop it. Set provider/model to override the default; specifying only a provider selects its first model.',
      parameters: Type.Object({
        task: Type.String({ minLength: 1, maxLength: 12000 }),
        provider: Type.Optional(Type.String({ maxLength: 160 })),
        model: Type.Optional(Type.String({ maxLength: 160 })),
      }),
      isConcurrencySafe: () => true,
      execute: async (args, { signal, executionId }) => {
        const child = delegation.delegate(id, args, signal, executionId);
        return {
          ...response(child),
          details: child,
          detailKeys: ['sessionId', 'state'],
        };
      },
    });
  ctx.effect(() =>
    ctx.harnessTools.register({ name: 'delegate', resolve: tool, visible: (id) => delegation.visible(id) }),
  );
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'send_message',
      resolve: (id) =>
        defineTool({
          name: 'send_message',
          label: 'Send message',
          description:
            'Send a message to a parent or direct child conversation. Steer is the default. Sending does not end your current run.',
          parameters: Type.Object({
            sessionId: Type.String({ minLength: 1, maxLength: 128 }),
            message: Type.String({ minLength: 1, maxLength: 12000 }),
            mode: Type.Optional(
              Type.Union([Type.Literal('steer'), Type.Literal('interrupt'), Type.Literal('queue')]),
            ),
          }),
          isConcurrencySafe: () => true,
          async execute({ sessionId, message, mode = 'steer' }, { signal, callId, executionId }) {
            signal.throwIfAborted();
            const sender = ctx.harnessSessions.get(id);
            const target = ctx.harnessSessions.get(sessionId);
            if (!sender || !target || (target.id !== sender.parentId && target.parentId !== sender.id))
              throw new Error('Choose a direct parent or child conversation');
            const deliveryId = createHash('sha256')
              .update(JSON.stringify([id, executionId, callId]))
              .digest('hex');
            const messageId = execution.send(sessionId, {
              message,
              mode,
              messageId: 'agent:' + deliveryId,
              origin: { source: 'agent', senderSessionId: id, taskId: executionId, label: 'Agent message' },
            });
            return { ...response({ messageId }), details: { messageId } };
          },
        }),
    }),
  );
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'subagent_control',
      resolve: (id) =>
        defineTool({
          name: 'subagent_control',
          label: 'Subagent',
          description:
            'List direct children, inspect a run and its answer (optionally by runId), or wait for or stop the active run.',
          parameters: Type.Object({
            action: Type.Union([
              Type.Literal('list'),
              Type.Literal('status'),
              Type.Literal('wait'),
              Type.Literal('stop'),
            ]),
            sessionId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
            runId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
          }),
          isConcurrencySafe: ({ action }) => action !== 'wait',
          async execute({ action, sessionId, runId }, { signal, waitFor }) {
            if (action === 'list')
              return response(
                sessions
                  .list()
                  .filter(({ parentId }) => parentId === id)
                  .map(({ id, title }) => ({ sessionId: id, title, run: execution.info(id) })),
              );
            const child = sessionId && sessions.get(sessionId);
            if (!child || child.parentId !== id) throw new DomainError('not_found', 'Subagent not found');
            const active = execution.currentRun(child.id);
            if (action === 'stop' && active) execution.stop(child.id, runId ?? active.id);
            if (action === 'wait' && active) {
              if (waitFor) await waitFor(active.id);
              else await ctx.harnessTasks.wait(active.id, signal);
              const result = execution.result(child.id, active.id);
              if (!result) throw new Error('Subagent settlement could not be saved');
              return response({ sessionId: child.id, title: child.title, ...result });
            }
            const run = execution.info(child.id);
            const details = { sessionId: child.id, title: child.title, run };
            const requested = action === 'status' ? runId : undefined;
            if (requested && requested !== run?.id) {
              const result = execution.result(child.id, requested);
              if (!result) throw new DomainError('not_found', 'Subagent run not found');
              return response({ ...details, ...result });
            }
            if ((action === 'wait' || action === 'status') && run && !isRunning(run))
              return response({ ...details, answer: execution.result(child.id, run.id)?.answer });
            return response(details);
          },
        }),
    }),
  );

  const notify = (run: RunInfo) => {
    const child = sessions.get(run.sessionId);
    if (!child?.parentId) return;
    try {
      if (execution.hasInbox(child.parentId, run.id + ':settled')) return;
      sessions.assertAvailable(child.id);
      const answer = run.error ?? execution.result(child.id, run.id)?.answer;
      execution.send(child.parentId, {
        message: 'Child run ' + run.state + (answer ? ': ' + answer.slice(0, 4000) : '.'),
        messageId: run.id + ':settled',
        mode: 'queue',
        origin: { source: 'agent', senderSessionId: child.id, taskId: run.id, label: 'Subagent finished' },
      });
    } catch (error) {
      if (!(error instanceof DomainError && ['conflict', 'not_found', 'unavailable'].includes(error.code)))
        ctx.logger.error('Could not deliver child run notification ' + run.id, error);
    }
  };
  ctx.on('runs/ended', notify);
  ctx.on('harness/start', () => {
    for (const { id, parentId } of sessions.list()) {
      if (!parentId || sessions.logError(id)) continue;
      for (const run of execution.settlements(id)) notify(run);
    }
  });
}
