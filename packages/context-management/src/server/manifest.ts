import { modelMessages } from '@mini-harness/conversation-execution/model-context';
import { closeUnfinishedTools, storedMessage } from '@mini-harness/conversation-execution/tool-journal';
import type { ConversationExecutionPort } from '@mini-harness/conversation-execution/api';
import { latestRequestSettings } from '@mini-harness/conversation-execution/model-requests';
import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { modelRetry, type RequestPreparation } from '@mini-harness/conversation-execution/execution-events';
import type { ModelRequestSnapshot } from '@mini-harness/llm/api';
import { prepareModelMessages, selectModel } from '@mini-harness/models/selection';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import { defineTool } from '@mini-harness/tools/api';
import { DomainError } from '@mini-harness/platform/errors';
import { Type } from 'typebox';
import type { ContextState } from '../shared/state.ts';
import { Config, validateSettings } from './config.ts';
import { configuration, ContextManagement } from './management.ts';
import { Statistics } from './statistics.ts';

export const metadata: PluginInfo = {
  publicConfig: ['autoCompact', 'triggerRatio', 'targetRatio', 'retainRatio', 'summaryModel'],
  title: 'Context Management',
  description: 'Prepare model context, compact history and track conversation usage',
};

function setup(ctx: Context) {
  const sessions = ctx.harnessSessions;
  const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
  const defaults = () => validateSettings(ctx.fiber.effectiveConfig);
  const namespace = 'context-management/settings';
  const key = 'settings';
  const settings = (id: string) => sessions.pluginRecords(id, namespace, { key })[0]?.data;
  const statistics = new WeakMap<Pick<SessionLogPort, 'entries' | 'entry'>, Statistics>();
  const prepare = async (
    request: ModelRequestSnapshot,
    step: RequestPreparation,
    reason: 'normal' | 'context-overflow' | 'image-limit',
  ) => {
    const log = sessions.log(step.sessionId);
    const models = step.context.get('harnessModels');
    if (!models) throw new DomainError('unavailable', 'Context management requires the model runtime');
    const { signal: _, ...prepared } = await new ContextManagement(
      models,
      step.binding,
      modelRetry(step.context, step.sessionId),
      step.context.get('harnessModelAudit')?.request,
    ).prepare(
      log,
      { ...request, signal: step.signal },
      step.projectMessages,
      configuration(settings(step.sessionId), defaults()).settings,
      step.taskId,
      reason,
    );
    return prepared;
  };
  ctx.on('runs/prepare-request', (request, step) => prepare(request, step, 'normal'));
  ctx.on('runs/recover-request', (request, step) => {
    const { kind } = step.failure;
    if (kind === 'context-overflow' || kind === 'image-limit') return prepare(request, step, kind);
  });

  async function compact(id: string) {
    const task = execution.runTask(ctx, id, async (scoped, { signal, id: taskId }) => {
      const log = sessions.log(id);
      closeUnfinishedTools(log);
      const messages = modelMessages(log);
      if (!messages.length) throw new DomainError('invalid_input', 'Nothing to compact in this conversation');
      const settingsForRequest = latestRequestSettings(log);
      if (!settingsForRequest)
        throw new DomainError('invalid_input', 'No model request has been prepared for this branch');
      const models = scoped.get('harnessModels');
      if (!models) throw new DomainError('unavailable', 'Context management requires the model runtime');
      const binding = selectModel(models, [settingsForRequest.model]);
      const { model, capabilities } = binding;
      const manager = new ContextManagement(
        models,
        binding,
        modelRetry(scoped, id),
        scoped.get('harnessModelAudit')?.request,
      );
      const projectMessages = async (messages: ModelRequestSnapshot['messages']) =>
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
      return manager.compact(
        log,
        request,
        projectMessages,
        configuration(settings(id), defaults()).settings,
        taskId,
      );
    });
    try {
      return Boolean(await task.result);
    } catch (error) {
      if (task.signal.aborted && error === task.signal.reason)
        throw new DomainError('unavailable', 'Compaction interrupted', { cause: error });
      throw error;
    }
  }

  function inspect(id: string) {
    return sessions.inspectLog(id, (log): ContextState => {
      let entry = statistics.get(log);
      if (!entry) {
        entry = new Statistics(log);
        statistics.set(log, entry);
      }
      return {
        ...configuration(settings(id), defaults()),
        ...entry.read(log.leafId),
      };
    });
  }

  function configure(id: string, value: unknown) {
    const custom = value === null ? null : validateSettings(value);
    if (custom?.summaryModel && !ctx.harnessModels.resolve(custom.summaryModel))
      throw new DomainError('invalid_input', 'Unknown summary model');
    sessions.assertAvailable(id);
    const log = sessions.log(id);
    if (custom || settings(id) != null)
      log.append({ type: 'plugin-record', category: 'state', namespace, key, data: custom });
  }

  ctx.provide('harnessContextManagement', { compact, inspect, configure });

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
  inject: ['harnessSessions', 'harnessModels', 'harnessTools', 'harnessConversationExecution'],
  provide: ['harnessContextManagement'],
  apply: setup,
};

export default plugin;

declare module 'mini-harness/cordis' {
  interface Context {
    harnessContextManagement: {
      compact(id: string): Promise<boolean>;
      inspect(id: string): ContextState;
      configure(id: string, value: unknown): void;
    };
  }
}
