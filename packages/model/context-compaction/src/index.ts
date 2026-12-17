import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { modelContext } from '@mini-harness/model-context';
import { deliveredMessage, transcriptMessage } from '@mini-harness/session-transcript';
import { originalToolExecution } from '@mini-harness/tool-journal';
import type { ConversationPort } from '@mini-harness/conversation';
import type { ProjectedMessage } from '@mini-harness/run-hooks';
import type { RequestPreparation } from '@mini-harness/agent-runner';
import { latestRequestSettings, recordModelRequests } from '@mini-harness/model-request-history';
import { modelRetryPolicy } from '@mini-harness/model-request';
import type { Context, Plugin } from '@mini-harness/cordis';
import type { ModelRequestSnapshot } from '@mini-harness/llm';
import { prepareModelMessages } from '@mini-harness/llm';
import { defineTool } from '@mini-harness/tools';
import { DomainError } from '@mini-harness/operation-error';
import { Type } from 'typebox';
import type { ContextSettings, ContextState } from '@mini-harness/context-management';
import { Config, validateSettings } from './config.ts';
import { configuration, ContextManagement, withCompaction } from './management.ts';
import { statistics } from './statistics.ts';

function setup(ctx: Context) {
  contributeFrontend(
    ctx,
    'browser',
    '@catyugu/mini-harness/context-management/frontend/browser/configuration',
  );
  const sessions = ctx.harnessSessions;
  const execution: ConversationPort = ctx.harnessConversation;
  const defaults = () => ctx.fiber.effectiveConfig as ContextSettings;
  ctx.on('internal/update', () => {});
  const namespace = 'context-management/settings';
  const key = 'settings';
  const settings = (id: string) => sessions.pluginRecords(id, namespace, { key })[0]?.data;
  const prepare = async (
    request: ModelRequestSnapshot,
    step: RequestPreparation,
    reason: 'normal' | 'context-overflow' | 'image-limit',
  ) => {
    const log = sessions.log(step.sessionId);
    const { signal: _, ...prepared } = await new ContextManagement(
      step.models,
      step.binding,
      step.retry,
      step.recordAuxiliaryRequest,
    ).prepare(
      log,
      { ...request, signal: step.signal },
      step.projectMessages,
      configuration(settings(step.sessionId), defaults()).settings,
      reason,
      execution.records(step.sessionId),
    );
    return prepared;
  };
  ctx.on('runs/prepare-request', (request, step) => prepare(request, step, 'normal'));
  ctx.on('runs/recover-request', (request, step) => {
    const { kind } = step.failure;
    if (kind === 'context-overflow' || kind === 'image-limit') return prepare(request, step, kind);
  });

  async function compact(id: string) {
    const task = execution.runTask(id, (scoped, { signal, id: taskId }) => {
      const records = execution.records(id);
      return withCompaction(records, async (recordId) => {
        const log = sessions.log(id);
        const { entries } = modelContext(log);
        if (!entries.length) return;
        const settingsForRequest = latestRequestSettings(log);
        if (!settingsForRequest)
          throw new DomainError('invalid_input', 'No model request has been prepared for this branch');
        const models = scoped.get('harnessModels');
        if (!models) throw new DomainError('unavailable', 'Context management requires the model runtime');
        const binding = models.resolve(settingsForRequest.model);
        if (!binding) throw new DomainError('invalid_input', 'Selected model is no longer available');
        const { model, capabilities } = binding;
        const manager = new ContextManagement(
          models,
          binding,
          modelRetryPolicy(scoped),
          recordModelRequests(scoped, log, { purpose: 'summary', taskId }),
        );
        const projectMessages = async (entries: readonly ProjectedMessage[]) =>
          prepareModelMessages(
            capabilities,
            entries.map(({ message }) => message),
          );
        const request = await manager.prune(
          log,
          {
            ...settingsForRequest,
            model,
            messages: await projectMessages(entries),
            signal,
          },
          projectMessages,
        );
        return manager.compact(
          log,
          request,
          projectMessages,
          configuration(settings(id), defaults()).settings,
          recordId,
          records,
        );
      });
    });
    try {
      return (await task.result) ? ('compacted' as const) : ('unchanged' as const);
    } catch (error) {
      if (task.signal.aborted) {
        if (ctx.fiber.signal.aborted)
          throw new DomainError('unavailable', 'Compaction interrupted', { cause: error });
        if (error === task.signal.reason || task.snapshot().state === 'cancelled')
          return 'cancelled' as const;
      }
      throw error;
    }
  }

  function inspect(id: string) {
    return sessions.inspectLog(id, (log): ContextState => {
      return {
        ...configuration(settings(id), defaults()),
        ...statistics(log),
      };
    });
  }

  function settingsRecord(value: unknown) {
    const data = value === null ? null : validateSettings(value);
    if (data?.summaryModel && !ctx.harnessModels.resolve(data.summaryModel))
      throw new DomainError('invalid_input', 'Unknown summary model');
    return { type: 'plugin-record', category: 'state', namespace, key, data } as const;
  }

  ctx.on('session/initialize', (_session, records, options) => {
    if (!options.has('context')) return;
    const record = settingsRecord(options.get('context'));
    options.delete('context');
    if (record.data) records.push(record);
  });

  function configure(id: string, value: unknown) {
    const record = settingsRecord(value);
    sessions.assertAvailable(id);
    if (record.data || settings(id) != null) sessions.log(id).append(record);
  }

  ctx.provide('harnessContextManagement', { compact, inspect, configure });

  ctx.harnessTools.register({
    name: 'read_context',
    visible: (id) => Boolean(sessions.get(id)),
    resolve: (id) =>
      defineTool({
        name: 'read_context',
        access: 'always',
        label: 'Read original context',
        description:
          'Read an original message, attachment or tool result by its session entry ID. Large text results are paged.',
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
          const stored = log.entry(entry);
          const message = raw
            ? (originalToolExecution(log, stored)?.fact ?? transcriptMessage(stored)?.message)
            : deliveredMessage(log, stored)?.message;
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
            .flatMap((part, index) => {
              if (part.type === 'text') return [part.text];
              if (part.type === 'image') return ['[Image ' + (index + 1) + ']'];
              return [];
            })
            .join('\n');
          const end = Math.min(offset + limit, text.length);
          return {
            state: 'finished',
            content: [
              {
                type: 'text',
                text:
                  text.slice(offset, end) + (end < text.length ? '\n[Continue with offset ' + end + ']' : ''),
              },
            ],
          };
        },
      }),
  });
}

const plugin: Plugin.Object = {
  Config,
  inject: ['harnessSessions', 'harnessModels', 'harnessTools', 'harnessConversation'],
  provide: ['harnessContextManagement'],
  apply: setup,
};

export default plugin;
