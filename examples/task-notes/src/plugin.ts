import { entryAddress } from '@catyugu/mini-harness/scopes';
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
import { ConfigSchema, endpoints } from './shared.ts';
import { Type, type Static } from '@catyugu/mini-harness/transport/endpoint';
import type { Context } from '@catyugu/mini-harness/cordis';
import { defineConfig } from '@catyugu/mini-harness/plugin-config';
export const provide = ['taskNotes'];
export const inject = [
  'harnessSessions',
  'harnessTasks',
  'harnessConversation',
  'harnessPluginData',
  'harnessPluginSecrets',
  'harnessPrompt',
  'harnessTools',
  'harnessRoutes',
  'harnessModels',
  'harnessProfileScopes',
];
import { HttpError } from '@catyugu/mini-harness/transport';
import type { Sessions, SessionRecords } from '@catyugu/mini-harness/sessions';
import type { ConversationPort } from '@catyugu/mini-harness/conversation';
import type { PluginData, PluginSecrets } from '@catyugu/mini-harness/plugin-data';
import type { PromptPort } from '@catyugu/mini-harness/prompt';
import type { ToolDefinition } from '@catyugu/mini-harness/tools';
import type { ModelCatalogPort } from '@catyugu/mini-harness/llm';
declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    taskNotes: { label(): string };
  }
}
export const Config = defineConfig(
  Type.Object(
    {
      ...ConfigSchema.properties,
      credentialKey: Type.String({ default: 'service-token', pattern: '^[a-z][a-z0-9-]*$' }),
    },
    { additionalProperties: false },
  ),
);
export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', 'mini-harness-task-notes/frontend/browser');
  const { id, scope } = entryAddress(ctx.fiber);
  const sessions: Sessions = ctx.harnessSessions;
  const execution: ConversationPort = ctx.harnessConversation;
  const followUps = new Map<string, () => boolean>();
  const data: PluginData = ctx.harnessPluginData;
  const secrets: PluginSecrets = ctx.harnessPluginSecrets;
  const prompt: PromptPort = ctx.harnessPrompt;
  const routes = ctx.harnessRoutes;
  const config = () => ctx.fiber.effectiveConfig as Static<typeof Config.jsonSchema>;
  ctx.on('internal/update', () => {});
  const label = () => config().label;
  ctx.provide('taskNotes', { label });
  data.write('seen', true);
  const hasCredential = () => secrets.read(config().credentialKey) !== undefined;
  prompt.register({ id, render: () => 'Task notes are available.' });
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
            pluginId: id,
            instanceId: scope ? scope + '/' + id : id,
          });
          await records.append(
            { note, author: config().author },
            { kind: 'note', title: label(), source: ['data', 'note'] },
          );
          return { state: 'finished', content: [{ type: 'text', text: 'Task note saved.' }] };
        },
      };
    },
  });
  routes.register(endpoints.cancel, ({ runId }) => {
    return {
      cancelled: followUps.get(runId)?.() ?? false,
    };
  });
  routes.register(endpoints.smoke, () => ({
    label: label(),
    ready: data.read('seen', false),
    credential: hasCredential(),
  }));
  routes.register(endpoints.credential, async ({ token }) => {
    await secrets.write(config().credentialKey, token);
    return { credential: hasCredential() };
  });
  routes.register(endpoints.followUp, async ({ parentId, message }, { signal }) => {
    sessions.assertAvailable(parentId);
    const scope = `session:${parentId}` as const;
    const context = await ctx.harnessProfileScopes.resolve(scope, signal);
    const models: ModelCatalogPort | undefined = context.get('harnessModels');
    if (!models) throw new Error('Model catalog is unavailable');
    const model = execution.history(parentId).selection?.model;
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
        ...(outcome.answer === undefined ? {} : { text: outcome.answer }),
      };
    } finally {
      followUps.delete(run.id);
    }
  });
}
