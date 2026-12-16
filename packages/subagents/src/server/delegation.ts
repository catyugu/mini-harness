import { createHash } from 'node:crypto';
import type { Context, Plugin } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { defineConfig } from '@mini-harness/platform/config';
import { isRunning, transcriptSelection } from '@mini-harness/conversation';
import type { ModelChoice } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionOrigin, SessionRecord } from '@mini-harness/sessions/identity';
import type { SessionInitialization } from '@mini-harness/sessions';
import { TaskPool } from '@mini-harness/tasks';
import { defineTool, type ToolContext } from '@mini-harness/tools';
import { Type, type Static } from 'typebox';
import { trajectoryLimits, trajectorySteps } from './trajectory.ts';

import { ConfigSchema } from '../index.ts';

type SubagentPolicy = Static<typeof ConfigSchema>;

const creationTools = {
  spawn: { label: 'Spawn', context: 'Start a child agent with empty history.' },
  fork: { label: 'Fork', context: 'Start a child agent with your history from before this tool call batch.' },
};

function childParameters(choices: ModelChoice[]) {
  const task = Type.String({ minLength: 1, maxLength: 12000 });
  const options = { additionalProperties: false };
  if (!choices.length) return Type.Object({ task }, options);
  const model = Type.Union(
    choices.map(({ provider, id }) =>
      Type.Object({ provider: Type.Literal(provider), id: Type.Literal(id) }, options),
    ),
  );
  return Type.Object({ task, model: Type.Optional(model) }, options);
}

const managedNamespace = 'subagents/managed';
const managedKey = 'managed';
const response = (value: unknown) => ({
  state: 'finished' as const,
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});

function childTitle(task: string) {
  const action = task
    .trim()
    .replace(/^in the workspace at [^,\n]+,\s*/i, '')
    .trim();
  return (action.split(/\r?\n/, 1)[0] || 'Subagent task').slice(0, 72);
}

export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessTools', 'harnessSessions', 'harnessModels', 'harnessConversation'],
  apply,
} satisfies Plugin.Object;

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/subagents/frontend/browser');
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const policy = () => ctx.fiber.effectiveConfig as SubagentPolicy;
  const pool = new TaskPool(policy().maxParallel);
  ctx.on('runs/policy', (id) => {
    if (sessions.pluginRecords(id, managedNamespace, { key: managedKey }).length) return { pool };
  });
  ctx.on('internal/update', (next) => {
    pool.limit = (next as SubagentPolicy).maxParallel;
  });

  function choices(): ModelChoice[] {
    const { allowModelSelection, allowedModels } = policy();
    if (!allowModelSelection || !allowedModels.length) return [];
    const models = ctx.harnessModels.list();
    return allowedModels.filter(({ provider, id }) =>
      models.some((m) => m.configured && m.provider === provider && m.id === id),
    );
  }

  const canCreate = (id: string) => sessions.ancestors(id).length < policy().maxDepth;
  async function createChild(
    ownerId: string,
    kind: keyof typeof creationTools,
    request: { task: string; model?: ModelChoice },
    { signal, executionId, callId, assertAllowed }: ToolContext,
  ) {
    signal.throwIfAborted();
    sessions.assertAvailable(ownerId);
    if (!canCreate(ownerId))
      throw new DomainError('conflict', 'Recursive subagents reached the configured depth limit');
    let origin: SessionOrigin | null = null;
    if (kind === 'fork') {
      if (!executionId)
        throw new DomainError('invalid_input', 'Fork requires a recorded conversation tool call');
      origin = { sessionId: ownerId, entryId: execution.toolCallParent(ownerId, executionId, callId) };
    }
    const selected = request.model;
    if (
      selected &&
      !choices().some(({ provider, id }) => selected.provider === provider && selected.id === id)
    )
      throw new DomainError('invalid_input', 'Choose an authorized child model or omit model to inherit.');
    const model = selected ?? sessions.inspectLog(ownerId, (log) => transcriptSelection(log)?.model);
    if (!model) throw new DomainError('invalid_input', 'Configure a model before starting a child agent');
    const prepared = execution.prepare({
      message: request.task,
      model,
      mode: 'queue',
      origin: {
        source: 'agent',
        senderSessionId: ownerId,
        ...(executionId === undefined ? {} : { taskId: executionId }),
        label: 'Agent message',
      },
    });
    assertAllowed();
    const input = { ownerId, title: childTitle(request.task) };
    const initial: SessionInitialization = {
      prepare: () => ({
        records: [
          {
            type: 'plugin-record',
            namespace: managedNamespace,
            category: 'execution',
            key: managedKey,
            data: true,
          },
          ...prepared.records,
        ],
        attachments: prepared.attachments,
      }),
    };
    const { id: sessionId } = origin
      ? await sessions.fork(origin, { ...input, initial })
      : await sessions.createInitialized(input, initial);
    const run = execution.wake(sessionId);
    if (!run) throw new DomainError('unavailable', 'Could not admit child input');
    return { sessionId, runId: run.id };
  }

  for (const name of ['spawn', 'fork'] as const) {
    const { label, context } = creationTools[name];
    ctx.harnessTools.register({
      name,
      visible: canCreate,
      resolve: (ownerId) => {
        const allowed = choices();
        return defineTool({
          name,
          access: 'normal',
          label,
          description:
            context +
            ' Returns sessionId and runId on admission.' +
            (allowed.length
              ? ' Optionally choose an authorized model or omit it to inherit the parent model.'
              : '') +
            ' Use subagent_control to inspect, wait for, or stop the run.',
          parameters: childParameters(allowed),
          isConcurrencySafe: () => true,
          async execute(request, context) {
            const receipt = await createChild(ownerId, name, request, context);
            return { ...response(receipt), details: receipt };
          },
        });
      },
    });
  }

  const rootId = (id: string) => sessions.ancestors(id).at(-1)?.id ?? id;
  function targetInTree(senderId: string, targetId: string): SessionRecord {
    sessions.assertAvailable(senderId);
    if (!sessions.get(targetId) || rootId(senderId) !== rootId(targetId))
      throw new DomainError('not_found', 'Agent not found in this ownership tree');
    return sessions.assertAvailable(targetId);
  }

  ctx.harnessTools.register({
    name: 'list_agents',
    resolve: (id) =>
      defineTool({
        name: 'list_agents',
        access: 'always',
        label: 'List agents',
        description:
          'List the other agents in your ownership tree, with their sessions and latest run status.',
        parameters: Type.Object({}, { additionalProperties: false }),
        isConcurrencySafe: () => true,
        async execute() {
          sessions.assertAvailable(id);
          const agents = sessions.descendants([rootId(id)]).flatMap((sessionId) => {
            if (sessionId === id) return [];
            const agent = sessions.get(sessionId);
            if (!agent) return [];
            const run = execution.info(sessionId);
            return [
              {
                sessionId,
                title: agent.title,
                ownerId: agent.ownerId,
                run: run && {
                  id: run.id,
                  state: run.state,
                  createdAt: run.createdAt,
                  finishedAt: run.finishedAt,
                },
              },
            ];
          });
          return response(agents);
        },
      }),
  });
  ctx.harnessTools.register({
    name: 'send_message',
    resolve: (id) =>
      defineTool({
        name: 'send_message',
        access: 'normal',
        label: 'Send message',
        description:
          'Send a message to another agent in your ownership tree. Steer is the default. Sending does not end your current run.',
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
          if (sessionId === id) throw new DomainError('invalid_input', 'Choose another agent');
          targetInTree(id, sessionId);
          const deliveryId = createHash('sha256')
            .update(JSON.stringify([id, executionId, callId]))
            .digest('hex');
          const messageId = execution.send(sessionId, {
            message,
            mode,
            messageId: 'agent:' + deliveryId,
            origin: {
              source: 'agent',
              senderSessionId: id,
              ...(executionId === undefined ? {} : { taskId: executionId }),
              label: 'Agent message',
            },
          });
          return response({ messageId });
        },
      }),
  });
  ctx.on('conversation/tool-acknowledgements', ({ sessionId: id }, fact) => {
    const { sessionId, runId } = fact.details ?? {};
    if (
      fact.toolName === 'subagent_control' &&
      typeof sessionId === 'string' &&
      typeof runId === 'string' &&
      sessions.get(sessionId)?.ownerId === id &&
      execution.result(sessionId, runId)
    )
      return [{ namespace: 'subagents', key: runId + ':settled' }];
  });
  ctx.harnessTools.register({
    name: 'subagent_control',
    resolve: (id) =>
      defineTool({
        name: 'subagent_control',
        access: 'normal',
        label: 'Subagent',
        description:
          'Inspect or wait up to 60 seconds for a run in your ownership tree. Stop only an active run of a direct child. By default selects the current run or the latest settlement on the selected branch. Trajectory returns the last steps of a direct child without changing it: each step is input, text, reasoning, tool-call or tool-result, and every text or argument is clipped.',
        parameters: Type.Object({
          action: Type.Union([
            Type.Literal('status'),
            Type.Literal('wait'),
            Type.Literal('stop'),
            Type.Literal('trajectory'),
          ]),
          sessionId: Type.String({ minLength: 1, maxLength: 128 }),
          runId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
          steps: Type.Optional(Type.Integer({ minimum: 1, maximum: trajectoryLimits.maxSteps })),
        }),
        isConcurrencySafe: ({ action }) => action !== 'wait',
        async execute({ action, sessionId, runId, steps }, { signal, waitFor }) {
          const { ownerId, title } = targetInTree(id, sessionId);
          const identity = { sessionId, title };
          if (action === 'trajectory') {
            if (ownerId !== id)
              throw new DomainError('invalid_input', 'Only a direct child trajectory can be read');
            const projection = execution.snapshot(sessionId);
            const trajectory = sessions.inspectLog(sessionId, (log) =>
              trajectorySteps(log, projection.partial, steps ?? trajectoryLimits.steps),
            );
            if (!trajectory.length) throw new DomainError('not_found', 'The child has no recorded steps');
            return response({
              ...identity,
              ...(projection.run ? { run: { id: projection.run.id, state: projection.run.state } } : {}),
              steps: trajectory,
            });
          }
          const current = execution.info(sessionId);
          const selected = runId ?? current?.id;
          const pending = isRunning(current) && current?.id === selected ? current : undefined;
          if (action === 'stop') {
            if (ownerId !== id)
              throw new DomainError('invalid_input', 'Only a direct child run can be stopped');
            if (!selected || !execution.stop(sessionId, selected))
              throw new DomainError('conflict', 'No matching active run to stop');
            return response({ ...identity, runId: selected });
          }
          if (action === 'status' && (!selected || pending)) return response({ ...identity, run: pending });
          if (!selected) throw new DomainError('not_found', 'Agent run not found');
          if (pending) {
            if (execution.currentRun(sessionId)?.id !== selected)
              throw new DomainError('unavailable', 'The agent run has not launched');
            if (!waitFor)
              throw new DomainError('unavailable', 'This execution does not support cooperative waiting');
            const deadline = AbortSignal.timeout(60_000);
            try {
              await waitFor(selected, deadline);
            } catch (error) {
              signal.throwIfAborted();
              if (error !== deadline.reason) throw error;
              return response({ ...identity, run: execution.info(sessionId) });
            }
            signal.throwIfAborted();
          }
          const result = execution.result(sessionId, selected);
          if (!result) {
            if (pending) throw new Error('Agent run settlement could not be saved');
            throw new DomainError('not_found', 'Agent run not found');
          }
          return {
            ...response({ ...identity, ...result }),
            details: { sessionId, runId: selected },
          };
        },
      }),
  });

  function notify(sessionId: string, settledRunId?: string) {
    const ownerId = sessions.get(sessionId)?.ownerId;
    if (!ownerId) return;
    try {
      sessions.assertAvailable(sessionId);
      if (!sessions.pluginRecords(sessionId, managedNamespace, { key: managedKey }).length) return;
      const runId = execution.settlements(sessionId)[0]?.id;
      if (!runId || (settledRunId !== undefined && runId !== settledRunId)) return;
      const messageId = runId + ':settled';
      if (execution.hasEvent(ownerId, { namespace: 'subagents', key: messageId })) return;
      const result = execution.result(sessionId, runId);
      if (!result) return;
      const { run, answer } = result;
      const outcome = run.error ?? answer;
      execution.postEvent(ownerId, {
        namespace: 'subagents',
        key: messageId,
        title: 'Subagent finished',
        text:
          'Child run ' +
          run.state +
          (outcome ? ': ' + outcome.slice(0, 4000) : '.') +
          '\nSession: ' +
          sessionId +
          '\nRun: ' +
          runId,
      });
    } catch (error) {
      if (!(error instanceof DomainError && ['conflict', 'not_found', 'unavailable'].includes(error.code)))
        ctx.logger.error('Could not deliver child run notification for ' + sessionId, error);
    }
  }
  ctx.on('runs/ended', ({ sessionId, id }) => notify(sessionId, id));
  const recover = () => {
    stopWatchingProfile();
    for (const { id, ownerId } of sessions.list()) if (ownerId) notify(id);
  };
  const stopWatchingProfile = ctx.on('profile/committed', recover);
  ctx.once('harness/start', recover);
}
