import { modelCandidates } from '@mini-harness/models/model-preference';
import { modelMessages, transcriptSelection } from './model-context.ts';
import { closeUnfinishedTools, recordToolExecution } from './tool-journal.ts';
import { toolAvailable } from '@mini-harness/tools/execution';
import { conversationTools } from './tool-selection.ts';
import type { Context, Plugin } from 'mini-harness/cordis';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { AgentTurn } from '@mini-harness/agent/api';
import {
  modelRetry,
  type InputContext,
  type StepContext,
  type RequestPreparation,
} from './execution-events.ts';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { SessionStore } from '@mini-harness/sessions/records';
import type { ModelChoice, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import type { ModelCatalogPort } from '@mini-harness/models/api';
import {
  isTextImageContent,
  validateNativeMessage,
  type NativeMessage,
  type NativeAssistantMessage,
  type NativeUserMessage,
} from '@mini-harness/llm/api';
import { recordPublisher } from './shared/stream.ts';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import type {} from './model-audit.ts';
import { recordModelAttempt, recordRequest } from './model-requests.ts';
import { applyTransforms, recoverRequest } from './transforms.ts';
import { toolFailure } from '@mini-harness/tools/execution';
import { type PreparedInput, type RunExecutionInput } from './execution-api.ts';
import {
  prepareModelMessages,
  resolveThinking,
  selectModel,
  assertImageInput,
} from '@mini-harness/models/selection';

const textOf = (message: NativeAssistantMessage) =>
  message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('');

function selectInputModel(
  models: ModelCatalogPort,
  item: PreparedInput,
  previous: ResolvedModelOptions | undefined,
  fallback: ModelChoice | undefined,
  parentId: string | null,
) {
  const choices = modelCandidates(
    item.model,
    previous?.model,
    fallback,
    parentId !== null || item.mode === 'steer' || item.origin.source !== 'user',
  );
  const selected = selectModel(
    models,
    choices,
    item.model
      ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
      : undefined,
  );
  return {
    ...selected,
    thinkingLevel: resolveThinking(selected.capabilities, item.thinkingLevel, previous?.thinkingLevel),
  };
}

export async function executeSession(
  sessions: Pick<SessionStore, 'workspacePath' | 'assertAvailable' | 'log'>,
  ctx: Context,
  record: SessionRecord,
  options: RunExecutionInput,
): Promise<string> {
  const { id } = record;
  const {
    task: { signal, id: runId, waitFor },
    revisionParentId,
    emit,
  } = options;
  const fallback = ctx.get('harnessModelPreference')?.recent() ?? undefined;
  const models = ctx.get('harnessModels');
  const agent = ctx.get('harnessAgent');
  const executeTools = ctx.get('harnessToolExecutor');
  const protocol = ctx.get('harnessToolProtocol');
  if (!models || !agent || !executeTools)
    throw new DomainError('unavailable', 'Conversation execution requires Models, Agent and a Tool Executor');
  signal.throwIfAborted();
  const log = sessions.log(id);
  if (revisionParentId === undefined) closeUnfinishedTools(log, modelMessages(log));
  const selection = (item: PreparedInput, previous = transcriptSelection(log)) => {
    const selected = selectInputModel(models, item, previous, fallback, record.parentId);
    assertImageInput(selected.capabilities, item.images.length);
    return selected;
  };

  const prepare = async (item: PreparedInput, selected: ReturnType<typeof selection>) => {
    const { origin } = item;
    const context: InputContext = {
      sessionId: id,
      model: selected.model,
      source: origin.source,
      signal,
      original: { ...item.original, images: item.images },
      cwd: sessions.workspacePath(id),
    };
    const sender = origin.senderSessionId ? ' from session ' + origin.senderSessionId : '';
    const taskRef = origin.taskId ? ' (task ' + origin.taskId + ')' : '';
    const text =
      origin.source === 'user' ? item.text : '[' + origin.source + sender + taskRef + '] ' + item.text;
    const initial: NativeUserMessage['content'] = [{ type: 'text', text }, ...item.images];
    const content = await applyTransforms(
      ctx.events.listeners('runs/prepare-input', scopeTarget(ctx)),
      initial,
      context,
    );
    validateNativeMessage({ role: 'user', content, timestamp: 0 });
    const preparedImages = content.filter((part) => part.type === 'image');
    assertImageInput(selected.capabilities, preparedImages.length);
    signal.throwIfAborted();
    sessions.assertAvailable(id);
    return {
      selection: { model: selected.model, thinkingLevel: selected.thinkingLevel },
      content,
    };
  };

  const prepareInput = (item: PreparedInput) => prepare(item, selection(item));
  const first = await options.deliver(
    ['interrupt', 'steer', 'queue'],
    (item) =>
      prepare(
        item,
        selection(
          item,
          transcriptSelection(log, revisionParentId === undefined ? log.leafId : revisionParentId),
        ),
      ),
    true,
  );
  if (!first) return '';
  if (revisionParentId !== undefined) closeUnfinishedTools(log, modelMessages(log));
  else
    while (await options.deliver(['interrupt'], prepareInput)) {
      // Coalesce messages accepted during the same interruption before requesting a model turn.
    }
  const audit = ctx.get('harnessModelAudit');
  let requestId: string | undefined;
  let modelStep = 0;
  const publisher = recordPublisher(emit);
  const target = scopeTarget(ctx);
  const toolTransforms = () => ctx.events.listeners('runs/tool-result', target);
  const prepareTurn = async (turn: number): Promise<AgentTurn> => {
    const current = transcriptSelection(log);
    if (!current) throw new Error('Configure a model before sending a message');
    const { model, thinkingLevel } = current;
    const cwd = sessions.workspacePath(id);
    const step: StepContext = { sessionId: id, turn, cwd, model, signal };
    const binding = selectModel(models, [model]);
    const { capabilities } = binding;
    const projectMessages = async (messages: NativeMessage[], requestSignal: AbortSignal) => {
      const hooks = ctx.events.listeners('runs/project-messages', target);
      const projected = await applyTransforms(hooks, hooks.length ? structuredClone(messages) : messages, {
        ...step,
        signal: requestSignal,
      });
      return prepareModelMessages(capabilities, projected);
    };
    const tools = conversationTools(ctx, id);
    const metadata = tools.map(({ name, description, parameters, label, metadata }) => ({
      name,
      description,
      parameters,
      label,
      metadata,
    }));
    const systemPrompt =
      (await ctx.get('harnessPrompt')?.build({ sessionId: id, cwd, tools: metadata, signal })) ?? '';
    const messages = await projectMessages(modelMessages(log), signal);
    const advertisedTools = new Map(tools.filter(toolAvailable).map((tool) => [tool.name, tool]));
    const schemas = metadata
      .filter(({ name }) => advertisedTools.has(name))
      .map(({ name, description, parameters }) => ({ name, description, parameters }));
    const preparation: RequestPreparation = {
      ...step,
      context: ctx,
      runId,
      binding,
      projectMessages,
    };
    const request = await applyTransforms(
      ctx.events.listeners('runs/prepare-request', target),
      {
        ...(protocol ? protocol.present(systemPrompt, schemas, step) : { systemPrompt, tools: schemas }),
        model,
        messages,
        thinkingLevel,
        signal,
      },
      preparation,
    );
    resolveThinking(capabilities, request.thinkingLevel);
    return {
      binding,
      request,
      recover: (request, failure) =>
        recoverRequest(ctx.events.listeners('runs/recover-request', target), request, {
          ...preparation,
          failure,
        }),
      executeTools,
      protocol,
      tools: advertisedTools,
      execution: {
        executionId: runId,
        async waitFor(id, signal) {
          await waitFor(id, signal);
        },
        start(call) {
          if (signal.aborted) return { state: 'skipped', reason: 'Agent run cancelled' };
          if (options.hasSteering(selection))
            return { state: 'skipped', reason: 'Skipped because a steering message arrived.' };
          const tool = advertisedTools.get(call.name);
          if (tool && ctx.get('harnessToolPolicy')?.(id, tool) === false)
            return { state: 'denied', reason: 'Tool denied by conversation policy: ' + call.name };
          emit({
            type: 'tool',
            id: call.id,
            name: call.name,
            arguments: call.arguments,
          });
          return undefined;
        },
        update(call, value) {
          if (toolTransforms().length) return;
          emit({
            type: 'tool',
            id: call.id,
            name: call.name,
            arguments: call.arguments,
            content: value.content,
          });
        },
        write(call, text, channel) {
          emit({ type: 'tool-output', id: call.id, channel, text });
        },
        async deliver(output, toolSignal) {
          const hooks = toolTransforms();
          let executionId: string | undefined;
          let transformError: Error | undefined;
          if (output.state === 'finished' && hooks.length) {
            executionId = recordToolExecution(log, output).id;
            try {
              const resultContext = {
                ...step,
                signal: toolSignal,
                tool: output.toolName,
                callId: output.toolCallId,
              };
              const content = await applyTransforms(hooks, output.content, resultContext);
              if (!isTextImageContent(content)) throw new Error('Invalid tool result content');
              output = { ...output, content };
            } catch (error) {
              if (!toolSignal.aborted) {
                output = {
                  ...toolFailure(
                    { name: output.toolName, id: output.toolCallId },
                    'Tool execution completed, but the model-visible result transformation failed.',
                  ),
                  elapsedMs: output.elapsedMs,
                  details: output.details,
                  detailKeys: output.detailKeys,
                };
                transformError = new Error('Could not transform the result of ' + output.toolName, {
                  cause: error,
                });
              }
            }
          }
          options.toolResult(output, transformError ? undefined : executionId);
          if (transformError) throw transformError;
        },
      },
    };
  };
  const answer = await agent
    .run({
      signal,
      retry: modelRetry(ctx, id),
      onEvent: (event) => {
        const displays: RecordPresentation[] = [];
        for (const { callback } of ctx.events.listeners('runs/records', target)) {
          const contribution = callback(event, publisher);
          if (!contribution?.length) continue;
          if (event.type !== 'assistant')
            throw new Error('Record presentations require a committed assistant message');
          displays.push(...contribution);
        }
        if (event.type === 'thinking') return;
        if (event.type === 'phase') {
          if (event.phase === 'model') modelStep = event.turn;
          return;
        }
        if (event.type === 'request') {
          requestId = recordRequest(log, event.request).id;
          audit?.request(log, requestId, event.request);
          return;
        }
        if (event.type === 'model-attempt') {
          if (!requestId) throw new Error('Missing model request for attempt');
          recordModelAttempt(log, {
            requestId,
            runId,
            step: modelStep,
            ...event.metrics,
          });
          return;
        }
        if (event.type !== 'assistant') {
          emit(event);
          return;
        }
        const { diagnostic, message: result } = event;
        if (diagnostic) audit?.diagnostic(log, diagnostic);
        options.assistant(result, displays.length ? displays : undefined);
      },
      afterTurn: async () => {
        if (await options.deliver(['steer'], prepareInput)) return 'continue';
      },
      prepare: prepareTurn,
    })
    .catch((error) => {
      if (signal.aborted) closeUnfinishedTools(log, modelMessages(log), true);
      throw error;
    });
  return textOf(answer);
}

export const metadata = {
  title: 'Agent execution strategy',
  description: 'Compose agent turns, models and tools for conversation runs',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessRunExecution'],
  apply(ctx) {
    ctx.provide('harnessRunExecution', {
      provider: ctx,
      execute: (scope, record, input) => executeSession(ctx.harnessSessions, scope, record, input),
    });
  },
};

export default plugin;
