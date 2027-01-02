import { scopeComposition, sendRun, writePlugin, fixture } from '@mini-harness/test-support';
import { toolRecords } from '@mini-harness/tool-presentation/shared';
import test from 'node:test';
import assert from 'node:assert/strict';

test('scoped models support inheritance without expanding global subagent authorization', async (t) => {
  const { ctx, paths, request, mock } = await fixture(t);
  const scopedChoice = { provider: 'scoped-only', id: 'parent-model' };
  const applicationChoice = ctx.harnessModelPreference.recent();
  assert.ok(applicationChoice);
  const scopedOverride = { provider: 'scoped-only', id: applicationChoice.id };
  const scopedModelsEntry = writePlugin(
    paths.plugins,
    'scoped-models',
    `
import { supportedThinking } from '@catyugu/mini-harness/model-selection/shared';
export const inject = ["harnessModels"];
export const provide = ["harnessModelSelection"];
export const apply = (ctx) => {
      const models = ${JSON.stringify([scopedChoice, applicationChoice, scopedOverride])};
      const [, allowed, local] = models;
      const resolve = ({ provider, id }) => models.find(m => m.provider === provider && m.id === id);
      const list = () => models.map(m => ({ ...m, name: m.id, configured: true, thinkingLevels: ['off'], input: ['text'] }));
      const calls = new Map([
        ['Delegate inherited', { name: 'spawn', arguments: { task: 'Inherited child task' } }],
        ['Delegate explicit', { name: 'spawn', arguments: { task: 'Explicit child task', model: allowed } }],
        ['Delegate scoped', { name: 'fork', arguments: { task: 'Scoped child task', model: local } }],
      ]);
      const source = {
        list, available: async () => list(),
        resolve(choice) {
          const model = resolve(choice);
          return model && { model, capabilities: { id: model.id, name: model.id, input: ['text'], contextWindow: 32000, maxTokens: 1024, thinkingLevels: ['off'] } };
        }
      };
      const adapter = {
        async *stream(request) {
          request.signal.throwIfAborted();
          const model = resolve(request.model);
          const last = request.messages.at(-1);
          const text = last.content.filter(part => part.type === 'text').map(part => part.text).join('');
          const call = last.role === 'user' && calls.get(text);
          if (call) {
            if (!request.tools.some(tool => tool.name === call.name)) throw new Error('Missing tool: ' + call.name);
            yield { type: 'done', message: { role: 'assistant', provider: model.provider, model: model.id, timestamp: Date.now(), stopReason: 'toolUse',
              content: [{ type: 'toolCall', id: text.replace(' ', '-'), ...call }] } };
          } else {
            const answer = 'Scoped ' + model.id;
            yield { type: 'text-delta', text: answer };
            yield { type: 'done', message: { role: 'assistant', provider: model.provider, model: model.id, timestamp: Date.now(), stopReason: 'stop',
              content: [{ type: 'text', text: answer }] } };
          }
        }
      };
      ctx.harnessModels.register(source, adapter);
      ctx.provide('harnessModelSelection', ({ models }, requested, previous) => {
        const binding = models.resolve(requested.model ?? previous?.model ?? allowed);
        if (!binding) return 'Model unavailable';
        const thinkingLevel = supportedThinking(binding.capabilities.thinkingLevels, requested.thinkingLevel, previous?.thinkingLevel);
        if (!thinkingLevel && requested.thinkingLevel != null) return 'Unsupported thinking level';
        return { binding, ...(thinkingLevel && { thinkingLevel }) };
      });
    };
`,
  );
  const parent = await ctx.harnessSessions.create();
  const sibling = await ctx.harnessSessions.create();
  assert.equal(ctx.harnessModels.resolve(scopedChoice), undefined);
  assert.equal(ctx.harnessModels.resolve(scopedOverride), undefined);
  await request.configure([
    {
      id: 'subagents',
      config: {
        maxDepth: 2,
        allowModelSelection: true,
        allowedModels: [applicationChoice, scopedOverride],
      },
    },
    scopeComposition({
      ['session:' + parent.id]: {
        isolate: { harnessModels: true, harnessModelSelection: true },
        config: [
          { id: 'scoped-model-runtime', name: '@catyugu/mini-harness/model-catalog', disabled: false },
          { ...scopedModelsEntry, disabled: false },
        ],
      },
    }),
  ]);

  for (const task of ['Delegate inherited', 'Delegate explicit']) {
    assert.equal(
      await sendRun(ctx, parent.id, task, undefined, { model: scopedChoice }),
      'Scoped parent-model',
    );
    assert.deepEqual(ctx.harnessModelPreference.recent(), applicationChoice);
  }
  assert.equal(await sendRun(ctx, parent.id, 'Continue without an explicit model'), 'Scoped parent-model');
  assert.deepEqual(ctx.harnessConversation.history(parent.id).selection?.model, scopedChoice);
  const children = ctx.harnessSessions.list().filter(({ ownerId }) => ownerId === parent.id);
  await Promise.all(children.map(({ id }) => ctx.harnessConversation.currentRun(id)?.result));
  assert.equal(children.length, 2);
  const inherited = children.find(({ title }) => title === 'Inherited child task');
  const explicit = children.find(({ title }) => title === 'Explicit child task');
  assert.ok(inherited);
  assert.ok(explicit);
  assert.deepEqual(ctx.harnessConversation.history(inherited.id).selection?.model, scopedChoice);
  assert.deepEqual(ctx.harnessConversation.history(explicit.id).selection?.model, applicationChoice);
  assert.equal(ctx.harnessConversation.info(inherited.id)?.state, 'completed');
  assert.equal(ctx.harnessConversation.info(explicit.id)?.state, 'completed');
  assert.deepEqual(
    toolRecords(ctx.harnessConversation.history(parent.id).timeline).map(({ content }) => content.state),
    ['finished', 'finished'],
  );

  // The same model ID under a scoped-only provider cannot revive a stale global grant.
  assert.equal(await sendRun(ctx, inherited.id, 'Delegate scoped'), 'Scoped parent-model');
  const [rejected] = toolRecords(ctx.harnessConversation.history(inherited.id).timeline);
  assert.ok(rejected);
  assert.equal(rejected.content.state, 'error');
  assert.match(JSON.stringify(rejected.content.content), /Invalid arguments for fork/);
  assert.deepEqual(ctx.harnessSessions.descendants([inherited.id]), [inherited]);
  assert.deepEqual(ctx.harnessModelPreference.recent(), applicationChoice);
  assert.equal(await sendRun(ctx, sibling.id, 'Use the application model'), 'Mock response');
  assert.deepEqual(ctx.harnessConversation.history(sibling.id).selection?.model, applicationChoice);
  assert.equal(mock.requests.length, 1);
});
