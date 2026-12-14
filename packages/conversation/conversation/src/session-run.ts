import { modelMessages, transcriptSelection } from './model-context.ts';
import { FiberState, type Context, type Plugin } from '@mini-harness/cordis';
import { entryAddress, scopeOf, scopeTarget } from '@mini-harness/scopes';
import type {
  ModelOptions,
  ResolvedModelOptions,
  ModelBinding,
  ModelCatalogPort,
  ModelRequestSnapshot,
} from '@mini-harness/llm';
import type { AgentEvent, AgentTurn } from '@mini-harness/agent';
import {
  presentTool,
  type InputContext,
  type StepContext,
  type ToolPresentationActivity,
} from './execution-events.ts';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions';
import {
  isTextImageContent,
  validateNativeMessage,
  type NativeMessage,
  type NativeUserMessage,
} from '@mini-harness/llm';
import type {
  RecordDisplay,
  RecordOwner,
  RecordPresentation,
  RecordPublisher,
} from '@mini-harness/sessions/display-record';
import { validateRecordPresentation } from '@mini-harness/sessions/projection';
import { messageRecord } from './transcript.ts';
import { observeModel, recordModelRequests } from './model-requests.ts';
import { modelRetryPolicy, type ModelFailure, type ModelRequestLifecycle } from '@mini-harness/llm/request';
import { applyTransforms, recoverRequest, type Transform } from './transforms.ts';
import type { PreparedInput, RunExecutionInput } from './execution-api.ts';
import { prepareModelMessages, resolveThinking, imageInputError } from '@mini-harness/llm';

/** Extensions of the default request preparation strategy, not of RunExecution. */
export interface RequestPreparation extends StepContext {
  readonly binding: ModelBinding;
  readonly models: Pick<ModelCatalogPort, 'resolve'>;
  readonly records: RecordPublisher;
  readonly retry: (failure: ModelFailure) => Promise<number | undefined>;
  readonly recordAuxiliaryRequest: ModelRequestLifecycle;
  projectMessages(messages: NativeMessage[], signal: AbortSignal): Promise<NativeMessage[]>;
}

interface RequestRecovery extends RequestPreparation {
  readonly failure: ModelFailure;
}

declare module '@mini-harness/cordis' {
  interface Events {
    'runs/agent-event'(
      event: AgentEvent,
      sink: RecordPublisher,
      owner: RecordOwner,
    ): readonly RecordDisplay[] | void;
    'runs/prepare-request': Transform<ModelRequestSnapshot, RequestPreparation>;
    'runs/recover-request': Transform<ModelRequestSnapshot, RequestRecovery>;
  }
}

function attachmentLocation(directory: string) {
  return (
    'Original uploads are stored in ' +
    JSON.stringify(directory) +
    '. Each indexed hash is the filename. Use ordinary filesystem paths. Do not modify original uploads.'
  );
}

function selectInput(
  ctx: Context,
  item: ModelOptions,
  previous: ResolvedModelOptions | undefined,
  images = 0,
) {
  const policy = ctx.get('harnessModelSelection');
  const models = ctx.get('harnessModels');
  if (!policy || !models) return 'Models and Model Selection are required to accept input';
  const recent = ctx.get('harnessModelPreference')?.recent() ?? undefined;
  const selected = policy({ models, recent }, item, previous);
  if (typeof selected === 'string') return selected;
  return imageInputError(selected.binding.capabilities, images) ?? selected;
}

async function executeSession(sessions: Sessions, scope: Context, id: string, input: RunExecutionInput) {
  const required = [
    'harnessModels',
    'harnessModelSelection',
    'harnessAgent',
    'harnessToolExecutor',
    'harnessTaskRecords',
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
    emit,
  } = options;
  const { harnessModels: models, harnessAgent: agent, harnessToolExecutor: executeTools } = ctx;
  signal.throwIfAborted();
  const log = sessions.log(id);
  const selection = (item: PreparedInput, leafId = log.leafId) =>
    selectInput(ctx, item, transcriptSelection(log, leafId), item.images.length);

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

  const advance = () =>
    options.advance({
      prepare: (item, { leafId }) => prepare(item, leafId),
      selectEvents: (requested) => {
        signal.throwIfAborted();
        const selected = selectInput(ctx, requested, transcriptSelection(log));
        if (typeof selected === 'string') throw new DomainError('invalid_input', selected);
        const { binding, ...settings } = selected;
        return { model: binding.model, ...settings };
      },
    });
  if (!(await advance())) return;
  const publisher = ctx.harnessTaskRecords;
  const retry = modelRetryPolicy(ctx);
  // These handles track only the observer's publication rights and lifecycle, not record contents.
  const observers = new Map<Context, { owner: RecordOwner; sink: RecordPublisher; ids: Set<string> }>();
  function observerRecords(context: Context) {
    const existing = observers.get(context);
    if (existing) return existing;
    const { id, path } = entryAddress(context.fiber);
    const owner = Object.freeze({ pluginId: id, instanceId: path.join('/') });
    const ids = new Set<string>();
    const sink: RecordPublisher = {
      set(record) {
        context.fiber.signal.throwIfAborted();
        if (
          record.plugin !== owner.pluginId ||
          record.instanceId !== owner.instanceId ||
          typeof record.id !== 'string' ||
          !record.id ||
          typeof record.kind !== 'string' ||
          !record.kind ||
          typeof record.title !== 'string' ||
          !record.title
        )
          throw new Error('Invalid observer record identity');
        publisher.set(structuredClone(record));
        ids.add(record.id);
      },
      append(id, channel, text) {
        context.fiber.signal.throwIfAborted();
        if (!ids.has(id)) throw new Error('Observer does not own record ' + id);
        publisher.append(id, channel, text);
      },
      remove(id) {
        if (!ids.delete(id)) return;
        publisher.remove(id);
      },
    };
    const entry = { owner, sink, ids };
    observers.set(context, entry);
    const dispose = context.effect(() => () => {
      for (const id of ids) sink.remove(id);
      observers.delete(context);
    });
    ctx.effect(() => dispose);
    return entry;
  }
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
    const prompt = await ctx.get('harnessPrompt')?.build({ sessionId: id, cwd, tools: metadata, signal });
    const directory = sessions.localAttachmentDirectory(id);
    const systemPrompt = [prompt, directory && attachmentLocation(directory)].filter(Boolean).join('\n\n');
    const messages = await projectMessages(modelMessages(log), signal);
    const advertisedTools = new Map(tools.map((tool) => [tool.name, tool]));
    const schemas = metadata.map(({ name, description, parameters }) => ({ name, description, parameters }));
    const preparation: RequestPreparation = {
      ...step,
      binding,
      models: { resolve: (choice) => models.resolve(choice) },
      records: publisher,
      retry,
      recordAuxiliaryRequest: recordModelRequests(ctx, log, { purpose: 'summary', taskId: runId }),
      projectMessages,
    };
    const request = await applyTransforms(
      ctx.events.listeners('runs/prepare-request', target),
      {
        systemPrompt,
        tools: schemas,
        model,
        messages,
        ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
      },
      preparation,
    );
    const thinking = resolveThinking(capabilities, request.thinkingLevel);
    if (typeof thinking === 'string') throw new DomainError('invalid_input', thinking);
    const source = Object.freeze({ sessionId: id, runId });
    const publishTool = (activity: Extract<ToolPresentationActivity, { type: 'live' }>['activity']) =>
      presentTool(ctx, scopeOf(ctx), source, { type: 'live', activity, records: publisher });
    return {
      binding,
      request,
      onRequest: recordModelRequests(ctx, log, { purpose: 'step', taskId: runId, step: turn }),
      recover: (request, failure) =>
        recoverRequest(ctx.events.listeners('runs/recover-request', target), request, {
          ...preparation,
          signal: failure.signal,
          failure,
        }),
      executeTools,
      tools: advertisedTools,
      execution: {
        executionId: runId,
        async waitFor(id, signal) {
          await waitFor(id, signal);
        },
        start(call) {
          if (signal.aborted) return { state: 'skipped', reason: 'Agent run cancelled' };
          publishTool({ type: 'progress', call });
          return undefined;
        },
        update: (call, update) => {
          if (!toolTransforms().length)
            publishTool({ type: 'progress', call, ...(update.content ? { content: update.content } : {}) });
        },
        write: (call, text, channel) => publishTool({ type: 'output', callId: call.id, text, channel }),
        async deliver({ origin, ...output }, toolSignal) {
          // Use the exact turn binding, never a fresh registry lookup or a synthetic result's name.
          const tool = origin === 'invocation' ? advertisedTools.get(output.toolName) : undefined;
          if (origin === 'invocation' && !tool)
            throw new Error('Tool settlement has no selected binding: ' + output.toolName);
          const hooks = toolTransforms();
          if (output.state !== 'finished' || !hooks.length) {
            options.toolExecution(output, 'accepted', tool);
            return;
          }
          const executionId = options.toolExecution(output, 'pending', tool);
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
    retry,
    onEvent: (event) => {
      const displays: RecordPresentation[] = [];
      for (const { context, callback } of ctx.events.listeners('runs/agent-event', target)) {
        try {
          const { owner, sink, ids } = observerRecords(context);
          const contribution = callback(structuredClone(event), sink, owner);
          if (!contribution?.length) continue;
          if (event.type !== 'assistant')
            throw new Error('Record presentations require a committed assistant message');
          const record = messageRecord({ message: event.message, runId });
          const accepted: RecordPresentation[] = [];
          for (const value of contribution) {
            const display = { ...JSON.parse(JSON.stringify(value)), owner } as RecordPresentation;
            validateRecordPresentation(record, display);
            if (
              display.id &&
              (displays.some((other) => other.id === display.id) ||
                accepted.some((other) => other.id === display.id) ||
                [...observers.values()].some((other) => other.ids !== ids && other.ids.has(display.id!)))
            )
              throw new Error('Conflicting observer record identity');
            accepted.push(display);
          }
          displays.push(...accepted);
        } catch (error) {
          context.logger.warn('Agent observation failed: %s', String(error));
        }
      }
      if (event.type === 'thinking') return;
      if (event.type !== 'assistant') {
        emit(event);
        return;
      }
      const { diagnostic, message: result } = event;
      options.assistant(result, displays.length ? displays : undefined);
      for (const display of displays)
        if (display.id) for (const observer of observers.values()) observer.ids.delete(display.id);
      if (diagnostic) observeModel(ctx, log, { type: 'diagnostic', ...diagnostic });
    },
    afterTurn: advance,
    prepare: prepareTurn,
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  provide: ['harnessRunExecution'],
  apply(ctx) {
    ctx.provide('harnessRunExecution', {
      provider: ctx,
      validateInput(scope, input, previous) {
        const selected = selectInput(scope, input, previous, input.images.length);
        return typeof selected === 'string' ? selected : undefined;
      },
      execute: (scope, id, input) => executeSession(ctx.harnessSessions, scope, id, input),
    });
  },
};

export default plugin;
