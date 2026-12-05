import { modelMessages } from '@mini-harness/conversation-execution/model-context';
import { closeUnfinishedTools, storedMessage } from '@mini-harness/conversation-execution/tool-journal';
import { latestRequestSettings } from '@mini-harness/conversation-execution/model-requests';
import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { modelRetry, type RequestPreparation } from '@mini-harness/conversation-execution/execution-events';
import type { LlmRequest } from '@mini-harness/llm/api';
import type {} from '@mini-harness/conversation-execution/api';
import { prepareModelMessages, selectModel } from '@mini-harness/models/selection';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { defineTool } from '@mini-harness/tools/api';
import { HttpError } from '@mini-harness/transport/routes';
import { Type } from 'typebox';
import type { ContextState } from '../shared/state.ts';
import { Config, validateSettings } from './config.ts';
import { configuration, ContextManagement } from './management.ts';
import { Statistics } from './statistics.ts';

export const metadata: PluginInfo = {
  title: 'Context Management',
  description: 'Prepare model context, compact history and track conversation usage',
  browser: 'packages/context-management/src/browser/setup.js',
  browserStyles: ['packages/context-management/src/browser/style.css'],
};

function setup(ctx: Context) {
  const { harnessSessions: sessions, harnessChanges: changes } = ctx;
  const notify = (id?: string) => changes.invalidate('context-management', id);
  const defaults = () => validateSettings(ctx.fiber.effectiveConfig);
  const namespace = 'context-management/settings';
  const key = 'settings';
  const settings = (id: string) => sessions.pluginRecords(id, namespace, { key })[0]?.data;
  const compactions = new Map<string, ReturnType<Context['harnessConversationExecution']['runTask']>>();
  const statistics = new WeakMap<Pick<SessionLogPort, 'entries' | 'entry'>, Statistics>();
  const prepare = (
    request: LlmRequest,
    step: RequestPreparation,
    reason: 'normal' | 'context-overflow' | 'image-limit',
  ) => {
    const log = sessions.log(step.sessionId);
    const models = step.context.get('harnessModels');
    if (!models) throw new HttpError('unavailable', 'Context management requires the model runtime');
    return new ContextManagement(
      models,
      step.binding,
      modelRetry(step.context, step.sessionId),
      step.context.get('harnessModelAudit'),
    ).prepare(
      log,
      { ...request, signal: step.signal },
      step.projectMessages,
      configuration(settings(step.sessionId), defaults()).settings,
      step.runId,
      reason,
    );
  };
  ctx.on('runs/prepare-request', (request, step) => prepare(request, step, 'normal'));
  ctx.on('runs/recover-request', (request, step) => {
    const { kind } = step.failure;
    if (kind === 'context-overflow' || kind === 'image-limit') return prepare(request, step, kind);
  });
  ctx.effect(() => changes.register('context-management'));
  ctx.effect(() => ctx.harnessProfileConfig.subscribe(() => notify()));
  ctx.effect(() => {
    const change = (event: Event) => {
      if (event instanceof CustomEvent && event.detail.commit) notify(event.detail.id);
    };
    sessions.events.addEventListener('change', change);
    return () => sessions.events.removeEventListener('change', change);
  });

  ctx.inject(['harnessRoutes'], (web) => {
    const { harnessRoutes: routes } = web;
    web.inject(['harnessConversationExecution'], (run) => {
      run.effect(() =>
        routes.register('POST', '/api/sessions/:id/compact', async ({ params }) => {
          const { id } = params;
          const task = run.harnessConversationExecution.runTask(
            ctx,
            id,
            async (scoped, { signal, id: taskId }) => {
              const log = sessions.log(id);
              closeUnfinishedTools(log);
              const messages = modelMessages(log);
              if (!messages.length)
                throw new HttpError('invalid_input', 'Nothing to compact in this conversation');
              const settingsForRequest = latestRequestSettings(log);
              if (!settingsForRequest)
                throw new HttpError('invalid_input', 'No model request has been prepared for this branch');
              const models = scoped.get('harnessModels');
              if (!models)
                throw new HttpError('unavailable', 'Context management requires the model runtime');
              const binding = selectModel(models, [settingsForRequest.model]);
              const { model, capabilities } = binding;
              const manager = new ContextManagement(
                models,
                binding,
                modelRetry(scoped, id),
                scoped.get('harnessModelAudit'),
              );
              const projectMessages = async (messages: LlmRequest['messages']) =>
                prepareModelMessages(capabilities, messages);
              const request = await manager.prune(
                log,
                {
                  ...settingsForRequest,
                  model,
                  messages: await projectMessages(messages),
                  signal,
                },
                projectMessages,
              );
              const compacted = await manager.compact(
                log,
                request,
                projectMessages,
                configuration(settings(id), defaults()).settings,
                taskId,
              );
              return Boolean(compacted);
            },
          );
          compactions.set(id, task);
          notify(id);
          try {
            return { ok: true, compacted: await task.result };
          } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return { cancelled: true };
            throw error;
          } finally {
            if (compactions.get(id) === task) {
              compactions.delete(id);
              notify(id);
            }
          }
        }),
      );
    });
    web.effect(() =>
      routes.register('POST', '/api/sessions/:id/compact/:task/cancel', ({ params }) => {
        const task = compactions.get(params.id);
        return {
          cancelled:
            task?.id === params.task && task.cancel(new DOMException('Compaction cancelled', 'AbortError')),
        };
      }),
    );
    web.effect(() =>
      routes.register('GET', '/api/sessions/:id/context', async ({ params }) => {
        const id = params.id;
        if (!sessions.get(id)) throw new HttpError('not_found', 'Conversation not found');
        const result = sessions.inspectLog(
          id,
          (log) => {
            let entry = statistics.get(log);
            if (!entry) {
              entry = new Statistics(log);
              statistics.set(log, entry);
            }
            return {
              ...configuration(settings(id), defaults()),
              ...entry.read(log.leafId),
            };
          },
          true,
        );
        return {
          ...(result ?? { ...configuration(undefined, defaults()), turns: 0, steps: 0, assistantUsage: {} }),
          compacting: compactions.get(id)?.id,
        } satisfies ContextState;
      }),
    );
    web.effect(() =>
      routes.register('PUT', '/api/sessions/:id/context', async ({ params, body }) => {
        const value = await body();
        const custom = value === null ? null : validateSettings(value);
        if (custom?.summaryModel && !ctx.harnessModels.resolve(custom.summaryModel))
          throw new HttpError('invalid_input', 'Unknown summary model');
        const log = sessions.log(params.id);
        if (custom || settings(params.id) != null)
          log.append({ type: 'plugin-record', scope: 'session', namespace, key, data: custom });
        return { ok: true };
      }),
    );
  });

  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'read_context',
      visible: (id) => Boolean(sessions.get(id)),
      resolve: (id) =>
        defineTool({
          name: 'read_context',
          label: 'Read original context',
          description:
            'Read an original message, attachment or tool result by its session entry ID. Large text results are paged.',
          tags: ['readOnly'],
          parameters: Type.Object(
            {
              entry: Type.String({ pattern: '^[a-fA-F0-9]{8,64}$' }),
              offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1_073_741_824 })),
              limit: Type.Optional(Type.Integer({ minimum: 128, maximum: 12_000 })),
              image: Type.Optional(Type.Integer({ minimum: 1 })),
              raw: Type.Optional(
                Type.Boolean({ description: 'Read the raw tool execution before result transforms.' }),
              ),
            },
            { additionalProperties: false },
          ),
          async execute({ entry, offset = 0, limit = 2400, image, raw }) {
            const log = sessions.log(id);
            const message = storedMessage(log, log.entry(entry), raw)?.message;
            if (!message)
              return { state: 'error', content: [{ type: 'text', text: 'Original message not found' }] };
            const parts = message.content;
            if (image !== undefined) {
              const part = parts[image - 1];
              if (part?.type !== 'image')
                return { state: 'error', content: [{ type: 'text', text: 'Original image not found' }] };
              return { state: 'finished', content: [part] };
            }
            const text = parts
              .flatMap((part, index) =>
                part.type === 'text'
                  ? [part.text]
                  : part.type === 'image'
                    ? ['[Image ' + (index + 1) + ']']
                    : [],
              )
              .join('\n');
            const end = Math.min(offset + limit, text.length);
            return {
              state: 'finished',
              content: [
                {
                  type: 'text',
                  text:
                    text.slice(offset, end) +
                    (end < text.length ? '\n[Continue with offset ' + end + ']' : ''),
                },
              ],
            };
          },
        }),
    }),
  );
}

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessModels', 'harnessTools', 'harnessChanges', 'harnessProfileConfig'],
  apply: setup,
};

export default plugin;
