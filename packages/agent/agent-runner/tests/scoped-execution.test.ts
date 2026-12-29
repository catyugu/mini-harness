import { scopeComposition, sendRun, expectPresent, writePlugin, fixture } from '@mini-harness/test-support';
import type { ResolvedTool } from '@mini-harness/tools';
import { runTool } from '@mini-harness/tool-invocation';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('native runs use the nearest scoped LLM provider while siblings retain the application adapter', async (t) => {
  const { app, paths, request, mock } = await fixture(t);
  const scopedLlmEntry = writePlugin(
    paths.plugins,
    'scoped-llm',
    `
export const inject = ["harnessModels"];
export const apply = (ctx, config) => { ctx.harnessModels.registerOverride({
      accepts: ({ provider }) => provider === 'local-mock',
      async *stream(request) {
        request.signal.throwIfAborted();
        yield { type: 'text-delta', text: config.answer };
        yield { type: 'done', message: { role: 'assistant', timestamp: Date.now(),
          content: [{ type: 'text', text: config.answer }], stopReason: 'stop' } };
      }
    }); };
`,
  );
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  const scope = (answer: string) => ({
    config: [
      {
        ...scopedLlmEntry,
        id: 'scoped-llm-' + answer.split(' ', 1).join('').toLowerCase(),
        disabled: false,
        config: { answer },
      },
    ],
  });
  const scopes = {
    ['session:' + parent.id]: scope('Parent adapter'),
    ['session:' + child.id]: scope('Child adapter'),
  };
  await request.configure([scopeComposition(scopes)]);
  assert.equal(await sendRun(app.runtime.ctx, parent.id, 'Parent task'), 'Parent adapter');
  assert.equal(await sendRun(app.runtime.ctx, child.id, 'Child task'), 'Child adapter');
  assert.equal(await sendRun(app.runtime.ctx, sibling.id, 'Sibling task'), 'Mock response');
  assert.equal(mock.requests.length, 1);
  assert.deepEqual(
    app.runtime.ctx.harnessProfileScopes.context(`session:${child.id}`).get('harnessModels')!.list(),
    app.runtime.ctx.harnessModels.list(),
  );
  await request.configure([
    scopeComposition({
      ['session:' + parent.id]: expectPresent(scopes['session:' + parent.id], 'parent scope'),
      ['session:' + child.id]: null,
    }),
  ]);
  assert.equal(await sendRun(app.runtime.ctx, child.id, 'Use inherited adapter'), 'Parent adapter');
  assert.equal(mock.requests.length, 1);
});

test('a replacement Agent runs within the configured session scope', async (t) => {
  const { app, paths, request } = await fixture(t);
  const file = join(paths.plugins, 'agent-lifetime.log');
  const customAgentEntry = writePlugin(
    paths.plugins,
    'custom-agent',
    `
import { appendFileSync } from 'node:fs';
export const provide = ['harnessAgent', 'agentMarker'];
export function apply(ctx) {
  ctx.provide('agentMarker', 'session service');
  ctx.on('runs/setup', (run) => {
    if (run.fiber === ctx.fiber || run.get('agentMarker') !== 'session service')
      throw new Error('Missing isolated run context');
    run.effect(() => () => appendFileSync(${JSON.stringify(file)}, 'settled\\n'));
  });
  ctx.provide('harnessAgent', {
    async run(input) {
      const turn = await input.prepare(1);
      const content = turn.request.messages.at(-1).content;
      const text = content[0].text;
      appendFileSync(${JSON.stringify(file)}, text + '\\n');
      if (text === 'fail') throw new Error('Expected custom agent failure');
      const message = { role: 'assistant', content: [{ type: 'text', text: 'Custom answer' }], timestamp: Date.now(), stopReason: 'stop' };
      input.onEvent?.({ type: 'assistant', message });
      return message;
    },
  });
}
`,
  );
  const root = app.runtime.ctx;
  const session = await root.harnessSessions.create();
  const sibling = await root.harnessSessions.create();
  await request.configure([
    scopeComposition({
      ['session:' + session.id]: {
        isolate: { harnessAgent: true, agentMarker: true },
        config: [{ ...customAgentEntry, disabled: false }],
      },
    }),
  ]);
  assert.equal(await sendRun(root, session.id, 'success'), 'Custom answer');
  assert.equal(readFileSync(file, 'utf8'), 'success\nsettled\n');
  await assert.rejects(sendRun(root, session.id, 'fail'), /Expected custom agent failure/);
  assert.equal(readFileSync(file, 'utf8'), 'success\nsettled\nfail\nsettled\n');
  assert.notEqual(await sendRun(root, sibling.id, 'Default loop'), 'Custom answer');
});

test('Agent setup contributes to the Run’s resolved Tools and Prompt services', async (t) => {
  const { app, mock, request } = await fixture(t, ({ messages }) => {
    const last = messages.at(-1);
    if (last?.role === 'tool') return last.content;
    return { tool: 'run_marker', args: {} };
  });
  const root = app.runtime.ctx;
  const markers: ResolvedTool[] = [];
  await root.plugin((ctx) => {
    ctx.on('runs/setup', (run, id) => {
      const tools = expectPresent(run.get('harnessTools'), 'Run tools');
      const prompt = expectPresent(run.get('harnessPrompt'), 'Run prompt');
      tools.register(
        {
          name: 'run_marker',
          access: 'always',
          description: 'A run-local tool',
          parameters: { type: 'object', properties: {} },
          async execute() {
            return { state: 'finished', content: [{ type: 'text', text: id }] };
          },
        },
        ctx.fiber,
      );
      prompt.register({ id: 'run-marker', render: () => 'Run marker ' + id }, ctx.fiber);
      markers.push(
        expectPresent(
          tools.list(id).find(({ name }) => name === 'run_marker'),
          'Run marker',
        ),
      );
    });
  });
  const first = await root.harnessSessions.create();
  const second = await root.harnessSessions.create({ workspaceId: null });
  const workspace = expectPresent(first.workspaceId, 'startup workspace');
  await request.configure([
    scopeComposition({
      [`workspace:${workspace}`]: {
        isolate: { harnessTools: true, harnessPrompt: true },
        config: [
          { id: 'scoped-tools', name: '@catyugu/mini-harness/tool-registry', disabled: false },
          { id: 'scoped-prompt', name: '@catyugu/mini-harness/scoped-prompt', disabled: false },
        ],
      },
    }),
  ]);
  const target = await root.harnessProfileScopes.resolve(`session:${first.id}`);
  assert.ok(root.harnessTools.list(first.id).some(({ name }) => name === 'read'));
  assert.deepEqual(target.get('harnessTools')?.list(first.id), []);
  assert.match(await sendRun(root, first.id, 'First run'), new RegExp(first.id));
  const firstRequest = expectPresent(mock.requests[0], 'first model request');
  assert.match(JSON.stringify(firstRequest.messages), new RegExp('Run marker ' + first.id));
  assert.match(JSON.stringify(firstRequest.tools), /run_marker/);
  assert.doesNotMatch(JSON.stringify(firstRequest.tools), /"name":"read"/);
  const marker = expectPresent(markers[0], 'first Run marker');
  assert.equal(marker.binding.signal.aborted, true);
  await assert.rejects(runTool(marker, 'expired', {}), /no longer available/);
  assert.match(await sendRun(root, second.id, 'Second run'), new RegExp(second.id));
  const secondRequest = expectPresent(mock.requests.at(-1), 'second model request');
  assert.match(JSON.stringify(secondRequest.messages), new RegExp('Run marker ' + second.id));
  assert.doesNotMatch(JSON.stringify(secondRequest.messages), new RegExp('Run marker ' + first.id));
  assert.match(JSON.stringify(secondRequest.tools), /"name":"read"/);
});
