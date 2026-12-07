import { createHash } from 'node:crypto';
import type { Context } from 'mini-harness/cordis';
import { isRunning } from '@mini-harness/conversation-execution/api';
import { transcriptSelection } from '@mini-harness/conversation-execution/model-context';
import type { ModelChoice, ModelSelection } from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor as waitForCleanup } from '@mini-harness/platform/wait';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import { TaskPool } from '@mini-harness/tasks/api';
import { defineTool, type ToolContext } from '@mini-harness/tools/api';
import { Type, type Static } from 'typebox';

interface SubagentPolicy {
  maxDepth: number;
  maxParallel: number;
  model: ModelChoice | null;
}

const creationTools = {
  spawn: { label: 'Spawn', context: 'Start a child agent with empty history.' },
  fork: { label: 'Fork', context: 'Start a child agent with your history from before this tool call batch.' },
};
const childParameters = Type.Object({
  task: Type.String({ minLength: 1, maxLength: 12000 }),
  provider: Type.Optional(Type.String({ maxLength: 160 })),
  model: Type.Optional(Type.String({ maxLength: 160 })),
});

type ChildRequest = Static<typeof childParameters>;

const initialRunNamespace = 'subagents/initial-run';
const initialRunKey = 'run';
const response = (value: unknown) => ({
  state: 'finished' as const,
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});

function childModel(
  { provider, model }: ChildRequest,
  inherited: () => ModelChoice | undefined,
): ModelSelection {
  const explicitProvider = provider?.trim();
  const explicitModel = model?.trim();
  if (explicitProvider)
    return explicitModel ? { provider: explicitProvider, id: explicitModel } : { provider: explicitProvider };
  const choice = inherited();
  if (!choice) throw new DomainError('invalid_input', 'Configure a model before starting a child agent');
  return { provider: choice.provider, id: explicitModel || choice.id };
}

function childTitle(task: string) {
  const action = task
    .trim()
    .replace(/^in the workspace at [^,\n]+,\s*/i, '')
    .trim();
  return (action.split(/\r?\n/, 1)[0] || 'Subagent task').slice(0, 72);
}

export function setup(ctx: Context) {
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const policy = () => ctx.fiber.effectiveConfig as unknown as SubagentPolicy;
  const pool = new TaskPool(policy().maxParallel);
  ctx.on('runs/policy', (id) => (sessions.get(id)?.ownerId ? { pool, provider: ctx } : undefined));
  ctx.on('internal/update', (next) => {
    const { model, maxParallel } = next as unknown as SubagentPolicy;
    if (model && !ctx.harnessModels.resolve(model))
      throw new DomainError('invalid_input', 'Unknown child model: ' + model.provider + '/' + model.id);
    pool.limit = maxParallel;
  });

  const canCreate = (id: string) => sessions.ancestors(id).length < policy().maxDepth;
  async function createChild(
    ownerId: string,
    kind: keyof typeof creationTools,
    request: ChildRequest,
    { signal, executionId, callId }: ToolContext,
  ) {
    signal.throwIfAborted();
    const parent = sessions.assertAvailable(ownerId);
    if (!canCreate(ownerId))
      throw new DomainError('conflict', 'Recursive subagents reached the configured depth limit');
    const model = childModel(
      request,
      () => policy().model ?? sessions.inspectLog(ownerId, (log) => transcriptSelection(log)?.model),
    );
    const title = childTitle(request.task);
    const fork = () => {
      if (!executionId)
        throw new DomainError('invalid_input', 'Fork requires a recorded conversation tool call');
      const sourceEntryId = execution.toolCallParent(ownerId, executionId, callId);
      return execution.fork(ownerId, { ownerId, title, sourceEntryId });
    };
    const { id: sessionId } =
      kind === 'fork' ? await fork() : sessions.create({ ownerId, workspaceId: parent.workspaceId, title });
    try {
      signal.throwIfAborted();
      execution.send(sessionId, {
        message: request.task,
        model,
        origin: { source: 'agent', senderSessionId: ownerId, taskId: executionId, label: 'Agent message' },
        mode: 'queue',
      });
    } catch (error) {
      // A log write failure leaves admission uncertain. Sessions and Execution own recovery.
      if (!sessions.logError(sessionId) && !execution.currentRun(sessionId)) {
        const cleanup = sessions.delete([sessionId]).catch((failure) => {
          ctx.logger.warn('Could not remove child session without a submitted task ' + sessionId, failure);
        });
        // Session cleanup can wait on Profile reconciliation, which can be draining this tool.
        await waitForCleanup(cleanup, signal);
      }
      throw error;
    }
    // After Inbox admission, leave the session intact even if we cannot return a receipt.
    const run = execution.currentRun(sessionId);
    if (!run) throw new Error('Child conversation accepted the task but could not admit a run: ' + sessionId);
    const runId = run.id;
    sessions.log(sessionId).append({
      type: 'plugin-record',
      namespace: initialRunNamespace,
      scope: 'session',
      key: initialRunKey,
      data: runId,
    });
    return { sessionId, runId };
  }

  for (const name of ['spawn', 'fork'] as const) {
    const { label, context } = creationTools[name];
    ctx.effect(() =>
      ctx.harnessTools.register({
        name,
        visible: canCreate,
        resolve: (ownerId) =>
          defineTool({
            name,
            label,
            description:
              context +
              ' Returns sessionId and runId on admission. Specify provider and/or model to override the default. Use subagent_control to inspect, wait for, or stop the run.',
            parameters: childParameters,
            isConcurrencySafe: () => true,
            async execute(request, context) {
              const receipt = await createChild(ownerId, name, request, context);
              return { ...response(receipt), details: receipt, detailKeys: ['sessionId', 'runId'] };
            },
          }),
      }),
    );
  }

  const rootId = (id: string) => sessions.ancestors(id).at(-1)?.id ?? id;
  function targetInTree(senderId: string, targetId: string): SessionRecord {
    sessions.assertAvailable(senderId);
    if (!sessions.get(targetId) || rootId(senderId) !== rootId(targetId))
      throw new DomainError('not_found', 'Agent not found in this ownership tree');
    return sessions.assertAvailable(targetId);
  }

  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'list_agents',
      resolve: (id) =>
        defineTool({
          name: 'list_agents',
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
    }),
  );
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'send_message',
      resolve: (id) =>
        defineTool({
          name: 'send_message',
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
            'Inspect or wait for a run in your ownership tree. Stop only an active run of a direct child. By default selects the active run or the latest settlement on the selected branch.',
          parameters: Type.Object({
            action: Type.Union([Type.Literal('status'), Type.Literal('wait'), Type.Literal('stop')]),
            sessionId: Type.String({ minLength: 1, maxLength: 128 }),
            runId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
          }),
          isConcurrencySafe: ({ action }) => action !== 'wait',
          async execute({ action, sessionId, runId }, { signal, waitFor }) {
            const { ownerId, title } = targetInTree(id, sessionId);
            const identity = { sessionId, title };
            const current = execution.info(sessionId);
            const selected = runId ?? current?.id;
            const live = isRunning(current) && current?.id === selected ? current : undefined;
            if (action === 'stop') {
              if (ownerId !== id)
                throw new DomainError('invalid_input', 'Only a direct child run can be stopped');
              if (!live || !execution.stop(sessionId, live.id))
                throw new DomainError('conflict', 'No matching active run to stop');
              return response({ ...identity, runId: live.id });
            }
            if (action === 'status' && (!selected || live)) return response({ ...identity, run: live });
            if (!selected) throw new DomainError('not_found', 'Agent run not found');
            if (live) {
              if (!waitFor)
                throw new DomainError('unavailable', 'This execution does not support cooperative waiting');
              await waitFor(selected);
              signal.throwIfAborted();
            }
            const result = execution.result(sessionId, selected);
            if (!result) {
              if (live) throw new Error('Agent run settlement could not be saved');
              throw new DomainError('not_found', 'Agent run not found');
            }
            return response({ ...identity, ...result });
          },
        }),
    }),
  );

  function notify(sessionId: string, settledRunId?: string) {
    const ownerId = sessions.get(sessionId)?.ownerId;
    if (!ownerId) return;
    try {
      sessions.assertAvailable(sessionId);
      const runId = sessions.pluginRecords<string>(sessionId, initialRunNamespace, { key: initialRunKey })[0]
        ?.data;
      if (!runId || (settledRunId !== undefined && runId !== settledRunId)) return;
      const messageId = runId + ':settled';
      if (execution.hasInbox(ownerId, messageId)) return;
      const result = execution.result(sessionId, runId);
      if (!result) return;
      const { run, answer } = result;
      const outcome = run.error ?? answer;
      execution.send(ownerId, {
        message: 'Child run ' + run.state + (outcome ? ': ' + outcome.slice(0, 4000) : '.'),
        messageId,
        mode: 'queue',
        origin: { source: 'agent', senderSessionId: sessionId, taskId: runId, label: 'Subagent finished' },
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
