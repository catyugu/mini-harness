import { closeUnfinishedTools, modelContext, type SessionContext } from './model-context.ts';
import { recordToolExecution } from './tool-journal.ts';
import { toolAvailable } from '@mini-harness/tools/execution';
import { conversationTools } from './tool-selection.ts';
import type { Context } from 'mini-harness/cordis';
import { scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { AgentTurn } from '@mini-harness/agent/api';
import {
  modelRetry,
  type InputContext,
  type StepContext,
  type RequestPreparation,
} from './execution-events.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { isDeepStrictEqual } from 'node:util';
import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { SessionStore } from '@mini-harness/sessions/records';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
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
import type { MessageMode } from './shared/queue.ts';
import type { MessageOrigin } from '@mini-harness/input/message';
import { recordModelRequest, recordModelAttempt, recordModelDiagnostic } from './model-audit.ts';
import { applyTransforms, recoverRequest } from './transforms.ts';
import { toolFailure } from '@mini-harness/tools/execution';
import { type InboxItem, type RunExecution, type RunExecutionInput } from './execution-api.ts';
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
  item: Pick<InboxItem, 'model' | 'thinkingLevel'> & Partial<Pick<InboxItem, 'mode' | 'origin'>>,
  previous: Pick<SessionContext, 'model' | 'thinkingLevel'>,
  fallback: ModelChoice | undefined,
  parentId: string | null,
) {
  const choices = item.model
    ? [item.model]
    : parentId || item.mode === 'steer' || item.origin?.source !== 'user'
      ? [previous.model, fallback]
      : [fallback, previous.model];
  const selected = selectModel(
    models,
    choices,
    item.model
      ? 'Unknown model: ' + item.model.provider + (item.model.id === undefined ? '' : '/' + item.model.id)
      : undefined,
  );
  return {
    ...selected,
    thinkingLevel: resolveThinking(selected.capabilities, item.thinkingLevel, previous.thinkingLevel),
  };
}

export class SessionRun implements RunExecution {
  constructor(private readonly sessions: Pick<SessionStore, 'workspacePath' | 'assertAvailable' | 'log'>) {}

  async execute(ctx: Context, record: SessionRecord, options: RunExecutionInput): Promise<string> {
    const { id } = record;
    const { signal, task, revision, inbox, emit } = options;
    const fallback = ctx.get('harnessModelPreference')?.recent() ?? undefined;
    const models = ctx.get('harnessModels');
    const agent = ctx.get('harnessAgent');
    const executor = ctx.get('harnessToolExecutor');
    if (!models || !agent || !executor)
      throw new DomainError(
        'unavailable',
        'Conversation execution requires Models, Agent and a Tool Executor',
      );
    const submissionId = task.id;
    signal.throwIfAborted();
    const log = this.sessions.log(id);
    if (!revision) closeUnfinishedTools(log);
    type Input = Pick<InboxItem, 'text' | 'images' | 'input' | 'model' | 'thinkingLevel'> &
      Partial<Pick<InboxItem, 'mode' | 'origin'>>;

    const selection = (item: Input, previous = modelContext(log)) => {
      const selected = selectInputModel(models, item, previous, fallback, record.parentId);
      assertImageInput(selected.capabilities, item.images.length);
      validateNativeMessage({
        role: 'user',
        content: [{ type: 'text', text: item.text }, ...item.images],
        timestamp: 0,
      });
      return selected;
    };

    const prepare = async (item: Input, selected: ReturnType<typeof selection>, origin: MessageOrigin) => {
      const presentation = item.input ?? { userText: item.text, attachments: [] };
      const context: InputContext = {
        sessionId: id,
        model: selected.model,
        source: origin.source,
        signal,
        original: { ...presentation, images: item.images },
        cwd: this.sessions.workspacePath(id),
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
      this.sessions.assertAvailable(id);
      return {
        selection: { model: selected.model, thinkingLevel: selected.thinkingLevel },
        presentation: isDeepStrictEqual(item.images, preparedImages)
          ? presentation
          : { ...presentation, images: item.images },
        content,
      };
    };

    const originOf = (item: InboxItem): MessageOrigin => item.origin ?? { source: 'user' };
    const deliver = (modes: MessageMode[], requireInput = false) =>
      inbox.deliver(modes, signal, (item) => prepare(item, selection(item), originOf(item)), requireInput);
    if (revision) {
      const origin = { source: 'user' } as const;
      revision.commit(
        await prepare(revision, selection(revision, modelContext(log, revision.parentId)), origin),
      );
      closeUnfinishedTools(log);
    } else {
      if (!(await deliver(['interrupt', 'steer', 'queue'], true))) return '';
      while (await deliver(['interrupt'])) {
        // Coalesce messages accepted during the same interruption before requesting a model turn.
      }
    }
    let requestId: string | undefined;
    let modelStep = 0;
    const publisher = recordPublisher(emit);
    const target = scopeTarget(ctx);
    const toolTransforms = () => ctx.events.listeners('runs/tool-result', target);
    const prepareTurn = async (turn: number): Promise<AgentTurn> => {
      const current = modelContext(log);
      const model = current.model;
      if (!model) throw new Error('Configure a model before sending a message');
      const cwd = this.sessions.workspacePath(id);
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
      const messages = await projectMessages(current.contextMessages, signal);
      const advertisedTools = new Map(tools.filter(toolAvailable).map((tool) => [tool.name, tool]));
      const schemas = metadata
        .filter(({ name }) => advertisedTools.has(name))
        .map(({ name, description, parameters }) => ({ name, description, parameters }));
      const preparation: RequestPreparation = {
        ...step,
        context: ctx,
        runId: submissionId,
        binding,
        projectMessages,
      };
      const request = await applyTransforms(
        ctx.events.listeners('runs/prepare-request', target),
        {
          ...executor.present(systemPrompt, schemas, step),
          model,
          messages,
          thinkingLevel: current.thinkingLevel,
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
        executor,
        tools: advertisedTools,
        execution: {
          executionId: task.id,
          async waitFor(id, signal) {
            await task.waitFor(id, signal);
          },
          start(call) {
            if (signal.aborted) return { state: 'skipped', reason: 'Agent run cancelled' };
            if (inbox.hasValid('steer', selection))
              return { state: 'skipped', reason: 'Skipped because a steering message arrived.' };
            const tool = advertisedTools.get(call.name);
            if (tool && ctx.get('harnessToolPolicy')?.(id, tool) === false)
              return { state: 'denied', reason: 'Tool denied by conversation policy: ' + call.name };
            emit({
              type: 'tool',
              id: call.id,
              name: call.name,
              state: 'running',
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
              state: 'running',
              arguments: call.arguments,
              content: value.content,
            });
          },
          write(call, text, channel) {
            emit({ type: 'tool-output', id: call.id, channel, text });
          },
        },
        async deliver(output, toolSignal, call) {
          const hooks = toolTransforms();
          let executionId: string | undefined;
          let transformError: Error | undefined;
          if (output.state === 'finished' && hooks.length) {
            executionId = recordToolExecution(log, output).id;
            try {
              const resultContext = { ...step, signal: toolSignal, tool: call.name, callId: call.id };
              const content = await applyTransforms(hooks, output.content, resultContext);
              if (!isTextImageContent(content)) throw new Error('Invalid tool result content');
              output = { ...output, content };
            } catch (error) {
              if (!toolSignal.aborted) {
                output = {
                  ...toolFailure(
                    call,
                    'Tool execution completed, but the model-visible result transformation failed.',
                  ),
                  elapsedMs: output.elapsedMs,
                  details: output.details,
                  detailKeys: output.detailKeys,
                };
                transformError = new Error('Could not transform the result of ' + call.name, {
                  cause: error,
                });
              }
            }
          }
          options.toolResult(output, call.arguments, transformError ? undefined : executionId);
          if (transformError) throw transformError;
        },
      };
    };
    const answer = await agent
      .run(ctx, {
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
            requestId = recordModelRequest(log, event.request).id;
            return;
          }
          if (event.type === 'model-attempt') {
            if (!requestId) throw new Error('Missing model request for attempt');
            recordModelAttempt(log, {
              requestId,
              runId: submissionId,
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
          if (diagnostic) recordModelDiagnostic(log, diagnostic);
          options.assistant(result, displays.length ? displays : undefined);
        },
        afterTurn: async () => {
          if (await deliver(['steer'])) return 'continue';
        },
        prepare: prepareTurn,
      })
      .catch((error) => {
        if (signal.aborted) closeUnfinishedTools(log, true);
        throw error;
      });
    return textOf(answer);
  }
}
