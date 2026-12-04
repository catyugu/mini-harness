import { closeUnfinishedTools, modelContext } from '@mini-harness/runs/model-context';
import { originalMessage } from '@mini-harness/runs/tool-journal';
import { modelAuditEntries, requestDefinition } from '@mini-harness/runs/model-audit';
import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { modelRetry, type RequestPreparation } from '@mini-harness/runs/execution-events';
import type { LlmRequest } from '@mini-harness/llm/api';
import type {} from '@mini-harness/runs/api';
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
  const compacting = new Set<string>();
  const statistics = new WeakMap<Pick<SessionLogPort, 'entries'>, Statistics>();
  const prepare = (
    request: LlmRequest,
    step: RequestPreparation,
    reason: 'normal' | 'context-overflow' | 'image-limit',
  ) => {
    const log = sessions.log(step.sessionId);
    const models = step.context.get('harnessModels');
    if (!models) throw new HttpError('unavailable', 'Context management requires the model runtime');
    return new ContextManagement(models, step.binding, modelRetry(step.context, step.sessionId)).prepare(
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
      if (event instanceof CustomEvent && event.detail.entryType) notify(event.detail.id);
    };
    sessions.events.addEventListener('change', change);
    return () => sessions.events.removeEventListener('change', change);
  });

  ctx.inject(['harnessRoutes'], (web) => {
    const { harnessRoutes: routes } = web;
    web.inject(['harnessRuns'], (run) => {
      run.effect(() =>
        routes.register('POST', '/api/sessions/:id/compact', async ({ params }) => {
          const { id } = params;
          try {
            const compacted = await run.harnessRuns.runTask(ctx, id, async (scoped, signal, taskId) => {
              compacting.add(id);
              notify(id);
              try {
                const log = sessions.log(id);
                closeUnfinishedTools(log);
                const projection = modelContext(log);
                if (!projection.contextMessages.length)
                  throw new HttpError('invalid_input', 'Nothing to compact in this conversation');
                const ancestors = new Set(log.branch().map(({ id }) => id));
                const latest = modelAuditEntries(log)
                  .reverse()
                  .find(
                    (entry) =>
                      entry.type === 'model-request' &&
                      !entry.request.purpose &&
                      entry.parentId !== null &&
                      ancestors.has(entry.parentId),
                  );
                if (!latest)
                  throw new HttpError('invalid_input', 'No model request has been prepared for this branch');
                const {
                  model: choice,
                  systemPrompt,
                  tools,
                  thinkingLevel,
                  maxTokens,
                } = requestDefinition(log, latest.id);
                const models = scoped.get('harnessModels');
                if (!models)
                  throw new HttpError('unavailable', 'Context management requires the model runtime');
                const binding = selectModel(models, [choice]);
                const { model, capabilities } = binding;
                const manager = new ContextManagement(models, binding, modelRetry(scoped, id));
                const projectMessages = async (messages: LlmRequest['messages']) =>
                  prepareModelMessages(capabilities, messages);
                const request = await manager.prune(
                  log,
                  {
                    model,
                    systemPrompt,
                    tools,
                    thinkingLevel,
                    maxTokens,
                    messages: await projectMessages(projection.contextMessages),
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
              } finally {
                compacting.delete(id);
                notify(id);
              }
            });
            return { ok: true, compacted };
          } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return { cancelled: true };
            throw error;
          }
        }),
      );
    });
    web.effect(() =>
      routes.register('GET', '/api/sessions/:id/context', async ({ params }) => {
        const id = params.id;
        if (!sessions.get(id)) throw new HttpError('not_found', 'Conversation not found');
        const result = sessions.inspectLog(
          id,
          (log) => {
            const projection = modelContext(log);
            let entry = statistics.get(log);
            if (!entry) {
              entry = new Statistics(log);
              statistics.set(log, entry);
            }
            return {
              ...configuration(settings(id), defaults()),
              ...entry.read(projection.leafId),
            };
          },
          true,
        );
        return {
          ...(result ?? { ...configuration(undefined, defaults()), turns: 0, steps: 0, assistantUsage: {} }),
          compacting: compacting.has(id) ? 'manual' : undefined,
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
            const message = originalMessage(log, log.entry(entry), raw);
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
