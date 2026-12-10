import { deliverEvents, pendingEvents } from './session-events.ts';
import { modelMessages, transcriptSelection } from './model-context.ts';
import { recordToolExecution } from './tool-journal.ts';
import { FiberState, type Context, type Plugin } from 'mini-harness/cordis';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { AgentTurn } from '@mini-harness/agent/api';
import type { InputContext, StepContext, RequestPreparation, ToolActivity } from './execution-events.ts';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions/records';
import {
  isTextImageContent,
  validateNativeMessage,
  type NativeMessage,
  type NativeUserMessage,
} from '@mini-harness/llm/api';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import { recordModelRequests } from './model-requests.ts';
import { applyTransforms, recoverRequest } from './transforms.ts';
import type { PreparedInput, RunExecutionInput } from './execution-api.ts';
import { prepareModelMessages, resolveThinking, imageInputError } from '@mini-harness/llm/selection';

export async function executeSession(
  sessions: Sessions,
  scope: Context,
  id: string,
  input: RunExecutionInput,
) {
  const required = [
    'harnessConversationExecution',
    'harnessModels',
    'harnessModelSelection',
    'harnessAgent',
    'harnessToolExecutor',
    'harnessRunRecords',
  ];
  const dependencies = scope.inject(required, () => {});
  try {
    const fiber = await dependencies;
    if (fiber.state !== FiberState.ACTIVE)
      throw new DomainError(
        'unavailable',
        'Conversation execution requires Models, Model Selection, Agent and a Tool Executor',
      );
    await input.task.runIn(fiber.ctx, () => runAgent(sessions, fiber.ctx, id, input));
  } finally {
    await dependencies.dispose();
  }
}

async function runAgent(
  sessions: Sessions,
  ctx: Context,
  id: string,
  options: RunExecutionInput,
): Promise<void> {
  const {
    task: { signal, id: runId, waitFor },
    revisionParentId,
    emit,
  } = options;
  const { harnessModels: models, harnessAgent: agent, harnessToolExecutor: executeTools } = ctx;
  const protocol = ctx.get('harnessToolProtocol');
  signal.throwIfAborted();
  const log = sessions.log(id);
  const selection = (item: PreparedInput, leafId = log.leafId) => {
    const selected = ctx.harnessModelSelection(ctx, item, transcriptSelection(log, leafId));
    if (typeof selected === 'string') return selected;
    return imageInputError(selected.binding.capabilities, item.images.length) ?? selected;
  };

  const prepare = async (item: PreparedInput, leafId = log.leafId) => {
    const selected = selection(item, leafId);
    if (typeof selected === 'string') return selected;
    const {
      binding: { model, capabilities },
      ...settings
    } = selected;
    const { origin } = item;
    const context: InputContext = {
      sessionId: id,
      model,
      source: origin.source,
      signal,
      original: item.original,
      cwd: sessions.workingDirectory(id),
    };
    const sender = origin.senderSessionId ? ' from session ' + origin.senderSessionId : '';
    const taskRef = origin.taskId ? ' (task ' + origin.taskId + ')' : '';
    const text =
      origin.source === 'user' ? item.text : '[' + origin.source + sender + taskRef + '] ' + item.text;
    const initial: NativeUserMessage['content'] = [{ type: 'text', text }, ...item.images];
    const hooks = ctx.events.listeners('runs/prepare-input', scopeTarget(ctx));
    const content = await applyTransforms(hooks, initial, context);
    validateNativeMessage({ role: 'user', content, timestamp: 0 });
    if (hooks.length) {
      const reason = imageInputError(capabilities, content.filter((part) => part.type === 'image').length);
      if (reason !== undefined) return reason;
    }
    signal.throwIfAborted();
    sessions.assertAvailable(id);
    return { selection: { model, ...settings }, content };
  };

  const prepareInput = (item: PreparedInput) => prepare(item);
  const first = await options.deliver({
    prepare: (item) => prepare(item, revisionParentId),
  });
  if (!first && !pendingEvents(log).length) return;
  if (revisionParentId === undefined)
    while (await options.deliver({ mode: 'interrupt', prepare: prepareInput })) {
      // Coalesce messages accepted during the same interruption before requesting a model turn.
    }
  const deliverPendingEvents = () => {
    if (!pendingEvents(log).length) return false;
    signal.throwIfAborted();
    const previous = transcriptSelection(log);
    const selected = ctx.harnessModelSelection(ctx, {}, previous);
    if (typeof selected === 'string') throw new DomainError('invalid_input', selected);
    const { binding, ...settings } = selected;
    return deliverEvents(log, runId, { model: binding.model, ...settings });
  };
  deliverPendingEvents();
  const audit = ctx.get('harnessModelAudit');
  const publisher = ctx.harnessRunRecords;
  const target = scopeTarget(ctx);
  const toolTransforms = () => ctx.events.listeners('runs/tool-result', target);
  const prepareTurn = async (turn: number): Promise<AgentTurn> => {
    const current = transcriptSelection(log);
    if (!current) throw new Error('Configure a model before sending a message');
    const { model, thinkingLevel } = current;
    const cwd = sessions.workingDirectory(id);
    const step: StepContext = { sessionId: id, turn, cwd, model, signal };
    const binding = models.resolve(model);
    if (!binding) throw new DomainError('invalid_input', 'Selected model is no longer available');
    const { capabilities } = binding;
    const projectMessages = async (messages: NativeMessage[], requestSignal: AbortSignal) => {
      const hooks = ctx.events.listeners('runs/project-messages', target);
      const projected = await applyTransforms(hooks, hooks.length ? structuredClone(messages) : messages, {
        ...step,
        signal: requestSignal,
      });
      return prepareModelMessages(capabilities, projected);
    };
    const tools = ctx.get('harnessTools')?.list({ resourceId: id }) ?? [];
    const metadata = tools.map(({ name, description, parameters, label, metadata }) => ({
      name,
      description,
      parameters,
      ...(label === undefined ? {} : { label }),
      ...(metadata === undefined ? {} : { metadata }),
    }));
    const systemPrompt =
      (await ctx.get('harnessPrompt')?.build({ sessionId: id, cwd, tools: metadata, signal })) ?? '';
    const messages = await projectMessages(modelMessages(log), signal);
    const advertisedTools = new Map(tools.map((tool) => [tool.name, tool]));
    const schemas = metadata.map(({ name, description, parameters }) => ({ name, description, parameters }));
    const preparation: RequestPreparation = {
      ...step,
      context: ctx,
      taskId: runId,
      binding,
      projectMessages,
    };
    const request = await applyTransforms(
      ctx.events.listeners('runs/prepare-request', target),
      {
        ...(protocol ? protocol.present(systemPrompt, schemas, step) : { systemPrompt, tools: schemas }),
        model,
        messages,
        ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      },
      preparation,
    );
    const thinking = resolveThinking(capabilities, request.thinkingLevel);
    if (typeof thinking === 'string') throw new DomainError('invalid_input', thinking);
    const observers = ctx.events.listeners('runs/tool-activity', target);
    const source = Object.freeze({ sessionId: id, runId });
    const publishTool = (activity: ToolActivity) => {
      for (const { context, callback } of observers) {
        try {
          callback.call(target, source, structuredClone(activity), publisher);
        } catch (error) {
          context.logger.warn('Tool presentation failed: %s', String(error));
        }
      }
    };
    return {
      binding,
      request,
      onRequest: recordModelRequests(log, { purpose: 'step', taskId: runId, step: turn }, audit?.request),
      recover: (request, failure) =>
        recoverRequest(ctx.events.listeners('runs/recover-request', target), request, {
          ...preparation,
          signal: failure.signal,
          failure,
        }),
      executeTools,
      ...(protocol ? { protocol } : {}),
      tools: advertisedTools,
      execution: {
        executionId: runId,
        async waitFor(id, signal) {
          await waitFor(id, signal);
        },
        start(call) {
          if (signal.aborted) return { state: 'skipped', reason: 'Agent run cancelled' };
          if (
            options.checkSteering((item) => {
              const selected = selection(item);
              if (typeof selected === 'string') return selected;
            })
          )
            return { state: 'skipped', reason: 'Skipped because a steering message arrived.' };
          publishTool({ type: 'progress', call });
          return undefined;
        },
        update: (call, update) => {
          if (!toolTransforms().length)
            publishTool({ type: 'progress', call, ...(update.content ? { content: update.content } : {}) });
        },
        write: (call, text, channel) => publishTool({ type: 'output', callId: call.id, text, channel }),
        async deliver(output, toolSignal) {
          const hooks = toolTransforms();
          if (output.state !== 'finished' || !hooks.length) {
            options.toolResult(output);
            return;
          }
          const { id: executionId } = recordToolExecution(log, runId, output);
          let content: NativeUserMessage['content'];
          try {
            content = await applyTransforms(hooks, output.content, {
              ...step,
              signal: toolSignal,
              tool: output.toolName,
              callId: output.toolCallId,
            });
            if (!isTextImageContent(content)) throw new Error('Invalid tool result content');
          } catch (error) {
            const state = toolSignal.aborted ? 'cancelled' : 'error';
            options.toolResult({
              executionId,
              state,
              content: [
                {
                  type: 'text',
                  text: 'Tool execution completed, but the model-visible result transformation failed.',
                },
              ],
            });
            if (!toolSignal.aborted)
              throw new Error('Could not transform the result of ' + output.toolName, { cause: error });
            return;
          }
          options.toolResult({ executionId, content });
        },
      },
    };
  };
  await agent.run({
    signal,
    retry: ctx.harnessConversationExecution.retryPolicy(ctx, id),
    onEvent: (event) => {
      const displays: RecordPresentation[] = [];
      for (const { callback } of ctx.events.listeners('runs/agent-event', target)) {
        const contribution = callback(event, publisher);
        if (!contribution?.length) continue;
        if (event.type !== 'assistant')
          throw new Error('Record presentations require a committed assistant message');
        displays.push(...contribution);
      }
      if (event.type === 'thinking') return;
      if (event.type !== 'assistant') {
        emit(event);
        return;
      }
      const { diagnostic, message: result } = event;
      if (diagnostic) audit?.diagnostic(log, diagnostic);
      options.assistant(result, displays.length ? displays : undefined);
    },
    afterTurn: async () => {
      const input = await options.deliver({ mode: 'steer', prepare: prepareInput });
      const events = deliverPendingEvents();
      return input !== undefined || events;
    },
    prepare: prepareTurn,
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessRunExecution'],
  apply(ctx) {
    ctx.provide('harnessRunExecution', {
      provider: ctx,
      execute: (scope, id, input) => executeSession(ctx.harnessSessions, scope, id, input),
    });
  },
};

export default plugin;
