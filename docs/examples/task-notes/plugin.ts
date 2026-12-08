import type { Context } from 'mini-harness/cordis';
import { defineConfig } from 'mini-harness/configuration';
export const provide = ['taskNotes'];
export const inject = [
  'harnessSessions',
  'harnessTasks',
  'harnessConversationExecution',
  'harnessPluginData',
  'harnessPluginSecrets',
  'harnessPrompt',
  'harnessTools',
  'harnessRoutes',
  'harnessModels',
  'harnessProfileScopes',
];
import { HttpError } from 'mini-harness/transport';
import type { Sessions, SessionRecords } from 'mini-harness/sessions';
import type { ConversationExecutionPort } from 'mini-harness/conversation-execution';
import type { PluginData, PluginSecrets } from 'mini-harness/plugin-data';
import type { PromptPort } from 'mini-harness/agent/prompt';
import type { ToolDefinition } from 'mini-harness/tools';
import type { ModelCatalogPort } from 'mini-harness/models';
import type { RoutePort } from 'mini-harness/transport';
declare module 'mini-harness/cordis' {
  interface Context {
    taskNotes: { label(): string };
  }
}
export const metadata = { publicConfig: ['label'] };

export const Config = defineConfig(
  {
    type: 'object',
    properties: {
      label: {
        type: 'string',
        title: 'Note label',
        default: 'Task progress',
      },
    },
    additionalProperties: false,
  },
  (config) => (typeof config.label !== 'string' || !config.label.trim() ? 'Enter a note label' : undefined),
);
export function apply(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
  const followUps = new Map<string, () => boolean>();
  const data: PluginData = ctx.harnessPluginData;
  const secrets: PluginSecrets = ctx.harnessPluginSecrets;
  const prompt: PromptPort = ctx.harnessPrompt;
  const routes: RoutePort = ctx.harnessRoutes;
  let { label } = ctx.fiber.effectiveConfig as { label: string };
  ctx.on('internal/update', (config: { label: string }) => {
    label = config.label;
  });
  ctx.provide('taskNotes', { label: () => label });
  data.write('seen', true);
  const hasCredential = () => secrets.read('service-token') !== undefined;
  ctx.effect(() => prompt.register({ id: 'task-notes', render: () => 'Task notes are available.' }));
  ctx.effect(() =>
    ctx.harnessTools.register({
      name: 'save_task_note',
      resolve(sessionId): ToolDefinition {
        return {
          name: 'save_task_note',
          access: 'normal',
          description: 'Record one line of task progress.',
          parameters: {
            type: 'object',
            properties: { note: { type: 'string', maxLength: 512 } },
            required: ['note'],
          },
          async execute(input) {
            const note = String(input.note);
            const records: SessionRecords = ctx.harnessSessions.records(sessionId, {
              pluginId: 'task-notes',
              instanceId: 'task-notes',
            });
            await records.append({ note }, { kind: 'note', title: label, source: ['data', 'note'] });
            return { state: 'finished', content: [{ type: 'text', text: 'Task note saved.' }] };
          },
        };
      },
    }),
  );
  ctx.effect(() =>
    routes.register('POST', '/api/extensions/task-notes/cancel-follow-up', async ({ body }) => {
      const { runId } = await body();
      return {
        cancelled: typeof runId === 'string' && (followUps.get(runId)?.() ?? false),
      };
    }),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/extensions/task-notes/smoke', () => ({
      label: label,
      ready: data.read('seen', false),
      credential: hasCredential(),
    })),
  );
  ctx.effect(() =>
    routes.register('PUT', '/api/extensions/task-notes/credential', async ({ body }) => {
      const token = (await body())?.token;
      if (typeof token !== 'string' || !token.trim())
        throw new HttpError('invalid_input', 'Enter a service token');
      secrets.write('service-token', token);
      return { credential: hasCredential() };
    }),
  );
  ctx.effect(() =>
    routes.register('POST', '/api/extensions/task-notes/follow-up', async ({ body, signal }) => {
      const { parentId, message } = (await body()) ?? {};
      if (
        typeof parentId !== 'string' ||
        typeof message !== 'string' ||
        !message.trim() ||
        !sessions.get(parentId)
      )
        throw new HttpError('invalid_input', 'Provide a parent conversation and a follow-up message');
      const scope = `session:${parentId}` as const;
      const context = await ctx.harnessProfileScopes.resolve(scope, signal);
      const models: ModelCatalogPort | undefined = context.get('harnessModels');
      if (!models) throw new Error('Model catalog is unavailable');
      const model = execution.history(parentId)?.model;
      if (!model || !models.resolve(model))
        throw new HttpError('invalid_input', 'Send a message to the parent conversation first');
      const child = await sessions.create({ ownerId: parentId, title: 'Task follow-up' });
      execution.send(child.id, {
        message,
        model,
        origin: { source: 'plugin', senderSessionId: parentId },
      });
      const run = execution.currentRun(child.id);
      if (!run) throw new Error('The follow-up could not start');
      followUps.set(run.id, run.cancel);
      try {
        await ctx.harnessTasks.wait(run.id, signal);
        const outcome = execution.result(child.id, run.id);
        if (!outcome) throw new Error('Missing follow-up outcome');
        return {
          childId: child.id,
          runId: run.id,
          state: outcome.run.state,
          text: outcome.answer,
        };
      } finally {
        followUps.delete(run.id);
      }
    }),
  );
}
