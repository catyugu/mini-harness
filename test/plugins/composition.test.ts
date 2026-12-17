import { scopeComposition, scopeDeclarations, setWebRequirements } from '../support/profile.ts';
import { toolRecords, conversationHistory, sendRun, sessionTools } from '../support/runs.ts';
import type { ResolvedTool } from '@mini-harness/tools';
import { runTool } from '@mini-harness/tool-invocation';
import { expectPresent } from '../support/required.ts';
import { Context } from '@mini-harness/cordis';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writePlugin } from '../support/plugin-fixture.ts';
import { join } from 'node:path';
import { fixture } from '../support/api-fixture.ts';
import { readProviderConfiguration } from '../support/mock-provider.ts';

const providerFixture = new URL('../support/scoped-providers.js', import.meta.url).href;

test('configured scopes share application resource owners', async (t) => {
  const { app } = await fixture(t);
  const root = app.runtime.ctx;
  const workspace = root.harnessWorkspaces.defaultId!;
  const session = await root.harnessSessions.create({ workspaceId: workspace });
  const address = `session:${session.id}` as const;

  for (const [name, service] of [
    ['@catyugu/mini-harness/sessions', 'harnessSessions'],
    ['@catyugu/mini-harness/workspace-catalog', 'harnessWorkspaces'],
  ] as const) {
    const slot = expectPresent(root[Context.isolate][service], service + ' application slot');
    const owner = expectPresent(root.reflect.store[slot], service + ' application owner').uid;
    await assert.rejects(
      app.runtime.configuration.update([
        scopeComposition({
          [address]: {
            isolate: { [service]: true },
            config: [{ id: 'duplicate', name, disabled: false }],
          },
        }),
      ]),
      /has been registered/,
    );
    const scoped = root.harnessProfileScopes.context(address);
    const scopedSlot = expectPresent(scoped[Context.isolate][service], service + ' scoped slot');
    // Tracked services wrap each caller; the provision identity identifies the shared owner.
    assert.equal(scopedSlot, slot, service + ' must resolve the application slot');
    assert.equal(root.reflect.store[slot]?.uid, owner, service + ' must retain its owner after rejection');
    assert.equal(scoped.reflect.store[scopedSlot]?.uid, owner, service + ' must share the original owner');
  }
  assert.equal(root.harnessSessions.get(session.id)?.workspaceId, workspace);
});

test('external services and their declared consumers compose through Cordis service ownership', async (t) => {
  const { paths, request } = await fixture(t);
  writePlugin(
    paths.plugins,
    'greeting-service',
    `
export const provide = ['exampleGreeting'];
export function apply(ctx) {
  ctx.provide('exampleGreeting', { greet: (name) => 'Hello, ' + name });
}
`,
  );
  writePlugin(
    paths.plugins,
    'greeting-route',
    `
import { endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';
export const inject = ['exampleGreeting', 'harnessRoutes'];
const hello = endpoint({
  method: 'GET',
  path: '/api/greeting/hello/:name',
  input: Type.Object({ name: Type.String() }),
  output: Type.Object({ greeting: Type.String() }),
});
export function apply(ctx) {
  ctx.harnessRoutes.register(hello, ({ name }) => ({
    greeting: ctx.exampleGreeting.greet(name) + (ctx.get('exampleSuffix') ?? ''),
  }));
}
`,
  );
  const patch = (data: unknown) => request('/settings', 'PATCH', { patches: data });
  const endpoint = '/greeting/hello/Harness';
  assert.equal(
    (
      await patch([
        {
          insert: [{ id: 'greeting-route', name: '../../plugins/greeting-route/plugin.js', disabled: false }],
        },
      ])
    ).status,
    200,
  );
  assert.equal((await request(endpoint)).status, 404);
  assert.equal(
    (
      await patch([
        { id: 'greeting-route', disabled: false },
        {
          insert: [
            { id: 'greeting-service', name: '../../plugins/greeting-service/plugin.js', disabled: false },
          ],
        },
      ])
    ).status,
    200,
  );
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness');
  writePlugin(
    paths.plugins,
    'suffix',
    "export const provide = [\"exampleSuffix\"];\nexport const apply = (ctx) => { ctx.provide('exampleSuffix', '!'); };",
  );
  assert.equal(
    (await patch([{ insert: [{ id: 'suffix', name: '../../plugins/suffix/plugin.js', disabled: false }] }]))
      .status,
    200,
  );
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness!');

  writePlugin(
    paths.plugins,
    'greeting-alt',
    "export const provide = [\"exampleGreeting\"];\nexport const apply = (ctx) => { ctx.provide('exampleGreeting', { greet: (name) => 'Welcome, ' + name }); };",
  );
  assert.match(
    (
      await patch([
        { insert: [{ id: 'greeting-alt', name: '../../plugins/greeting-alt/plugin.js', disabled: false }] },
      ])
    ).body.error,
    /has been registered/,
  );
  assert.equal(
    (
      await patch([
        { id: 'greeting-service', disabled: true },
        { insert: [{ id: 'greeting-alt', name: '../../plugins/greeting-alt/plugin.js', disabled: false }] },
      ])
    ).status,
    200,
  );
  assert.equal((await request(endpoint)).body.greeting, 'Welcome, Harness!');
  const graph = (await request('/plugins/diagnostics')).body;
  assert.equal(
    expectPresent(
      graph.find(({ id }: { id: string }) => id === 'greeting-route'),
      'greeting route',
    ).services.exampleGreeting,
    'greeting-alt',
  );
  assert.equal(
    (
      await patch([
        { id: 'greeting-alt', disabled: true },
        { id: 'greeting-service', disabled: false },
      ])
    ).status,
    200,
  );
  assert.equal((await request(endpoint)).body.greeting, 'Hello, Harness!');
});

test('scoped plugins inherit services and contributions and release their own resources', async (t) => {
  const { app, paths, root, request, mock } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Finished greeting' : { tool: 'scoped_greeting', args: {} },
  );
  writePlugin(
    paths.plugins,
    'scoped-greeting',
    `
import { scopeOf } from '@catyugu/mini-harness/scopes';
export const inject = ['exampleGreeting', 'harnessSessions', 'harnessTools'];
export function apply(ctx) {
  const sessions = ctx.harnessSessions;
  const session = sessions.list().find(({ id }) => sessions.scope(id) === scopeOf(ctx));
  if (!session) throw new Error('Mount the greeting tool in a session scope.');
  ctx.harnessTools.register({
    name: 'scoped_greeting', access: 'always', description: 'Return a greeting',
    parameters: { type: 'object' },
    async execute() {
      return { state: 'finished', content: [{ type: 'text', text: ctx.exampleGreeting.greet(session.id) }] };
    },
  });
  ctx.on('tool-presentation/content', ({ tool, content }) =>
    tool === 'scoped_greeting' ? [{ type: 'text', text: 'Greeting returned.' }] : content,
  );
}
`,
  );
  const cleaned = join(root, 'released');
  writePlugin(
    paths.plugins,
    'workspace-greeting',
    `
export const provide = ["exampleGreeting"];
export const inject = ["harnessSessions","harnessWorkspaces","harnessRoutes","harnessPluginData","harnessProfileScopes"];
import { scopeOf } from '@catyugu/mini-harness/scopes';
import { appendFileSync } from 'node:fs';
export const apply = (ctx, config) => {
      if (config.fail) throw new Error('Scoped setup failed');
      ctx.effect(() => () => appendFileSync(${JSON.stringify(cleaned)}, 'released\\n'));
      const workspaces = ctx.harnessWorkspaces;
      const workspaceId = workspaces.list().find(({ id }) => workspaces.scope(id) === scopeOf(ctx)).id;
      ctx.provide('exampleGreeting', { greet: (name) => workspaceId + ':' + name });
      const sessions = ctx.harnessSessions;
      const prefix = '/api/workspace-greeting/' + workspaceId;
      ctx.harnessRoutes.raw('POST', prefix + '/start', () => sessions.create({ title: 'Scoped root', workspaceId }));
      ctx.harnessRoutes.raw('POST', prefix + '/tools', async ({ body }) => {
        const { input: id } = await body();
        const target = await ctx.harnessProfileScopes.resolve('session:' + id);
        return target.get('harnessTools').list(id).map(({ name }) => name);
      });
      ctx.harnessRoutes.raw('POST', prefix + '/lookup', async ({ body }) => sessions.get((await body()).input));
      ctx.harnessRoutes.raw('POST', prefix + '/greet', async ({ body }) => {
        const { input } = await body();
        ctx.harnessPluginData.write('seen', input);
        return { workspaceId, input };
      });
    };
`,
  );
  const secondWorkspace = join(root, 'other');
  mkdirSync(secondWorkspace);
  const workspace = (await request('/workspaces', 'POST', { path: secondWorkspace })).body;
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  const outside = await app.runtime.ctx.harnessSessions.create({ workspaceId: workspace.id });
  const workspaceKey = 'workspace:' + parent.workspaceId;
  const sessionKey = 'session:' + parent.id;
  const scopes = {
    [workspaceKey]: {
      isolate: { exampleGreeting: true as const },
      config: [
        { id: 'workspace-greeting', name: '../../plugins/workspace-greeting/plugin.js', disabled: false },
      ],
    },
    [sessionKey]: {
      config: [{ id: 'scoped-tool', name: '../../plugins/scoped-greeting/plugin.js', disabled: false }],
    },
  };
  const enabled = await request('/settings', 'PATCH', { patches: [scopeComposition(scopes)] });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  const catalog = await request('/plugins', 'GET');
  assert.equal(catalog.status, 200);
  assert.ok(
    !catalog.body.some(({ id }: { id: string }) => id === 'workspace-greeting' || id === 'scoped-tool'),
  );
  assert.equal(existsSync(cleaned), false);
  const operation = (key: string, action = 'greet') =>
    '/workspace-greeting/' + key.slice('workspace:'.length) + '/' + action;
  const created = await request(operation(workspaceKey, 'start'), 'POST', {});
  assert.equal(created.status, 200);
  assert.equal(created.body.ownerId, null);
  assert.equal(created.body.workspaceId, parent.workspaceId);
  assert.equal(
    (await request(operation(workspaceKey, 'lookup'), 'POST', { input: outside.id })).body.id,
    outside.id,
  );
  assert.deepEqual((await request(operation(workspaceKey), 'POST', { input: 'World' })).body, {
    workspaceId: parent.workspaceId,
    input: 'World',
  });
  assert.equal((await request(operation('workspace:' + workspace.id), 'POST', {})).status, 404);
  const instance = join(
    paths.home,
    'plugin-data',
    'workspace-greeting',
    createHash('sha256').update(workspaceKey).digest('hex'),
  );
  assert.ok(existsSync(join(instance, 'seen.json')));
  for (const id of [parent.id, child.id, sibling.id, outside.id])
    await app.runtime.ctx.harnessProfileScopes.resolve(`session:${id}`);
  const names = (id: string) => sessionTools(app.runtime.ctx, id).map(({ name }) => name);
  assert.ok(!app.runtime.ctx.harnessTools.list(parent.id).some(({ name }) => name === 'scoped_greeting'));
  assert.ok(names(parent.id).includes('scoped_greeting'));
  assert.ok(
    (await request(operation(workspaceKey, 'tools'), 'POST', { input: parent.id })).body.includes(
      'scoped_greeting',
    ),
  );
  assert.ok(
    (await request(operation(workspaceKey, 'tools'), 'POST', { input: outside.id })).body.includes('read'),
  );
  assert.ok(names(child.id).includes('scoped_greeting'));
  assert.ok(names(child.id).includes('read'));
  for (const id of [sibling.id, outside.id]) {
    assert.ok(!names(id).includes('scoped_greeting'));
    assert.ok(names(id).includes('read'));
  }
  const tool = expectPresent(
    sessionTools(app.runtime.ctx, child.id).find(({ name }) => name === 'scoped_greeting'),
    'scoped greeting tool',
  );
  assert.match(JSON.stringify(await runTool(tool, 'scope', {})), new RegExp(parent.id));
  assert.equal(await sendRun(app.runtime.ctx, parent.id, 'Run scoped greeting'), 'Finished greeting');
  const saved = (await request('/sessions/' + parent.id + '/history')).body;
  assert.deepEqual(
    expectPresent(toolRecords(saved.timeline)[0], 'persisted tool result').content.content?.[0],
    { type: 'text', text: 'Greeting returned.' },
  );
  assert.ok(JSON.stringify(mock.requests).includes(parent.workspaceId + ':' + parent.id));

  const rejected = await request('/settings', 'PATCH', {
    patches: [
      scopeComposition({
        ...scopes,
        [workspaceKey]: {
          ...scopes[workspaceKey],
          config: [
            {
              id: 'workspace-greeting',
              name: '../../plugins/workspace-greeting/plugin.js',
              disabled: false,
              config: { fail: true },
            },
          ],
        },
      }),
    ],
  });
  assert.equal(rejected.status, 400);
  assert.match(rejected.body.error, /workspace-greeting: Scoped setup failed/);
  assert.ok(names(child.id).includes('scoped_greeting'));
  const removed = await request('/workspaces/' + parent.workspaceId, 'DELETE');
  assert.equal(removed.status, 200);
  assert.ok(removed.body.deleted.includes(created.body.id));
  assert.equal(readFileSync(cleaned, 'utf8'), 'released\nreleased\n');
  assert.deepEqual(scopeDeclarations(app.runtime.settings), []);
  assert.equal(existsSync(instance), false);
  assert.equal((await request(operation(workspaceKey), 'POST', {})).status, 404);
  assert.ok(names(outside.id).includes('read'));
});

test('read-only tool declarations follow the same policy for every plugin', async (t) => {
  const { app, mock, paths, request } = await fixture(t);
  writePlugin(
    paths.plugins,
    'replacement',
    `
export const inject = ["harnessTools"];
export const apply = (ctx) => {
      for (const name of ['read', 'custom', 'write_like']) ctx.harnessTools.register({
        name, access: name === 'write_like' ? 'normal' : 'always', description: 'replacement', parameters: { type: 'object' },
        async execute() { return { state: 'finished', content: [{ type: 'text', text: 'Authorized local read' }] }; }
      });
    };
`,
  );
  const { ctx } = app.runtime;
  const registry = ctx.harnessSessions;
  const parent = await registry.create();
  const child = await registry.create({ ownerId: parent.id });
  ctx.harnessConversationPermissions.set(parent.id, 'readOnly');
  ctx.harnessApprovals.setMode(child.id, 'automatic');
  const original = expectPresent(
    sessionTools(ctx, child.id).find(({ name }) => name === 'read'),
    'inherited read tool',
  );
  assert.ok(sessionTools(ctx, child.id).some(({ name }) => name === 'load_skill'));
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          scopeComposition({
            ['session:' + child.id]: {
              config: [{ id: 'replacement', name: '../../plugins/replacement/plugin.js', disabled: false }],
            },
          }),
        ],
      })
    ).status,
    200,
  );
  await ctx.harnessProfileScopes.resolve(`session:${child.id}`);
  await assert.rejects(runTool(original, 'old', { path: 'README.md' }), /no longer available/);
  await sendRun(app.runtime.ctx, child.id, 'Continue');
  const sent = expectPresent(mock.requests.at(-1), 'request with tools');
  assert.equal(JSON.stringify(sent.tools).includes('"name":"read"'), true);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"custom"'), true);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"write_like"'), false);
  assert.equal(JSON.stringify(sent.tools).includes('"name":"load_skill"'), true);
  assert.doesNotMatch(JSON.stringify(sent.tools), /"name":"(?:shell|terminal_open|write)"/);
  const custom = expectPresent(
    sessionTools(ctx, child.id).find(({ name }) => name === 'custom'),
    'read-only registration',
  );
  assert.match(JSON.stringify(await runTool(custom, 'read', {})), /Authorized local read/);
});

test('explicit Profile composition can replace the default tool policy without a provider whitelist', async (t) => {
  const { app, mock, paths, request } = await fixture(t);
  writePlugin(
    paths.plugins,
    'deny-tools',
    `
export const provide = ['harnessToolPolicy'];
export function apply(ctx) {
  ctx.provide('harnessToolPolicy', () => false);
}
`,
  );
  const root = app.runtime.ctx;
  const session = await root.harnessSessions.create();
  const advertised = async () => {
    await sendRun(root, session.id, 'Inspect available tools');
    return JSON.stringify(mock.requests.at(-1)?.tools ?? []);
  };
  assert.match(await advertised(), /"name":"read"/);
  const duplicate = await request('/settings', 'PATCH', {
    patches: [
      { insert: [{ id: 'deny-tools', name: '../../plugins/deny-tools/plugin.js', disabled: false }] },
    ],
  });
  assert.notEqual(duplicate.status, 200);
  const replacement = await request('/settings', 'PATCH', {
    patches: [
      { id: 'tool-policy', disabled: true },
      { insert: [{ id: 'deny-tools', name: '../../plugins/deny-tools/plugin.js', disabled: false }] },
    ],
  });
  assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
  assert.equal(await advertised(), '[]');
  assert.deepEqual(sessionTools(root, session.id), []);
  assert.equal(
    (await request('/settings', 'PATCH', { patches: [{ id: 'deny-tools', disabled: true }] })).status,
    200,
  );
  assert.equal(await advertised(), '[]');
  const restored = await request('/settings', 'PATCH', {
    patches: [
      { id: 'tool-policy', disabled: false },
      { id: 'deny-tools', disabled: true },
    ],
  });
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.match(await advertised(), /"name":"read"/);
});

test('native runs use the nearest scoped LLM provider while siblings retain the application adapter', async (t) => {
  const { app, paths, request, mock } = await fixture(t);
  writePlugin(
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
        id: 'scoped-llm-' + answer.split(' ', 1).join('').toLowerCase(),
        name: '../../plugins/scoped-llm/plugin.js',
        disabled: false,
        config: { answer },
      },
    ],
  });
  const scopes = {
    ['session:' + parent.id]: scope('Parent adapter'),
    ['session:' + child.id]: scope('Child adapter'),
  };
  const configured = await request('/settings', 'PATCH', { patches: [scopeComposition(scopes)] });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  assert.equal(await sendRun(app.runtime.ctx, parent.id, 'Parent task'), 'Parent adapter');
  assert.equal(await sendRun(app.runtime.ctx, child.id, 'Child task'), 'Child adapter');
  assert.equal(await sendRun(app.runtime.ctx, sibling.id, 'Sibling task'), 'Mock response');
  assert.equal(mock.requests.length, 1);
  assert.deepEqual(
    app.runtime.ctx.harnessProfileScopes.context(`session:${child.id}`).get('harnessModels')!.list(),
    app.runtime.ctx.harnessModels.list(),
  );
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          scopeComposition({
            ['session:' + parent.id]: expectPresent(scopes['session:' + parent.id], 'parent scope'),
            ['session:' + child.id]: null,
          }),
        ],
      })
    ).status,
    200,
  );
  assert.equal(await sendRun(app.runtime.ctx, child.id, 'Use inherited adapter'), 'Parent adapter');
  assert.equal(mock.requests.length, 1);
});

test('native file and shell tools use scoped file and process services without changing siblings', async (t) => {
  const { app, paths, request } = await fixture(t, ({ messages }) => {
    const last = expectPresent(messages.at(-1), 'model input');
    if (last.content.startsWith('[agent ')) return 'Observed child update';
    if (last.role === 'tool') return 'Completed';
    if (last.content.startsWith('read')) return { tool: 'read', args: { path: 'note.txt' } };
    return { tool: 'shell', args: { command: 'requested command' } };
  });
  const applicationWorkspace = app.runtime.ctx.harnessWorkspaces.get(
    expectPresent(app.runtime.ctx.harnessWorkspaces.defaultId, 'default workspace'),
  ).path;
  writeFileSync(join(applicationWorkspace, 'note.txt'), 'application file');
  writeFileSync(join(paths.home, 'scoped.txt'), 'scoped file');
  writePlugin(
    paths.plugins,
    'application-process',
    `
import { processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessProcess"];
export const apply = (ctx) => { ctx.provide('harnessProcess', processProvider('application process')); };
`,
  );
  writePlugin(
    paths.plugins,
    'scoped-environment',
    `
import { fileProvider, processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessFileAccess","harnessProcess"];
export const apply = (ctx) => {
  ctx.provide('harnessFileAccess', fileProvider('note.txt', ${JSON.stringify(join(paths.home, 'scoped.txt'))}));
  ctx.provide('harnessProcess', processProvider('parent process'));
};
`,
  );
  writePlugin(
    paths.plugins,
    'scoped-process',
    `
import { processProvider } from ${JSON.stringify(providerFixture)};
export const provide = ["harnessProcess"];
export const apply = (ctx) => { ctx.provide('harnessProcess', processProvider('scoped process')); };
`,
  );
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  const configured = await request('/settings', 'PATCH', {
    patches: [
      { id: 'terminal', disabled: false },
      { id: 'process', disabled: true },
      {
        insert: [
          { id: 'application-process', name: '../../plugins/application-process/plugin.js', disabled: false },
        ],
      },
      scopeComposition({
        ['session:' + parent.id]: {
          isolate: { harnessFileAccess: true, harnessProcess: true },
          config: [
            {
              id: 'scoped-environment',
              name: '../../plugins/scoped-environment/plugin.js',
              disabled: false,
            },
          ],
        },
        ['session:' + child.id]: {
          isolate: { harnessProcess: true },
          config: [{ id: 'scoped-process', name: '../../plugins/scoped-process/plugin.js', disabled: false }],
        },
      }),
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const preview = (id: string) =>
    request('/workspaces/' + parent.workspaceId + '/files/preview?path=note.txt&sessionId=' + id);
  assert.equal(
    (await preview(parent.id)).body.text,
    'scoped file',
    'HTTP inspection prepares the lazy scope',
  );
  assert.equal((await preview(sibling.id)).body.text, 'application file');
  const lastTool = (id: string) =>
    expectPresent(toolRecords(conversationHistory(app.runtime.ctx, id).timeline).at(-1), 'tool result')
      .content;
  await sendRun(app.runtime.ctx, child.id, 'read in inherited scope');
  assert.match(JSON.stringify(lastTool(child.id).content), /scoped file/);
  await sendRun(app.runtime.ctx, sibling.id, 'read in sibling');
  assert.match(JSON.stringify(lastTool(sibling.id).content), /application file/);
  for (const [id, expected] of [
    [parent.id, 'parent process'],
    [child.id, 'scoped process'],
    [sibling.id, 'application process'],
  ] as const) {
    await sendRun(app.runtime.ctx, id, 'shell execution');
    assert.deepEqual((await request('/approvals')).body, []);
    assert.equal(lastTool(id).state, 'finished');
    assert.match(JSON.stringify(lastTool(id).content), new RegExp(expected));
  }
});

test('scoped models support inheritance without expanding global subagent authorization', async (t) => {
  const { app, paths, request, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const scopedChoice = { provider: 'scoped-only', id: 'parent-model' };
  const applicationChoice = ctx.harnessModelPreference.recent();
  assert.ok(applicationChoice);
  const scopedOverride = { provider: 'scoped-only', id: applicationChoice.id };
  writePlugin(
    paths.plugins,
    'scoped-models',
    `
import { resolveThinking } from '@catyugu/mini-harness/model-selection';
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
        const thinking = resolveThinking(binding.capabilities, requested.thinkingLevel, previous?.thinkingLevel);
        if (typeof thinking === 'string') return thinking;
        return { binding, ...thinking };
      });
    };
`,
  );
  const parent = await ctx.harnessSessions.create();
  const sibling = await ctx.harnessSessions.create();
  assert.equal(ctx.harnessModels.resolve(scopedChoice), undefined);
  assert.equal(ctx.harnessModels.resolve(scopedOverride), undefined);
  const configured = await request('/settings', 'PATCH', {
    patches: [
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
            { id: 'scoped-models', name: '../../plugins/scoped-models/plugin.js', disabled: false },
          ],
        },
      }),
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));

  for (const task of ['Delegate inherited', 'Delegate explicit']) {
    assert.equal(
      await sendRun(ctx, parent.id, task, undefined, { model: scopedChoice }),
      'Scoped parent-model',
    );
    assert.deepEqual(ctx.harnessModelPreference.recent(), applicationChoice);
  }
  assert.equal(await sendRun(ctx, parent.id, 'Continue without an explicit model'), 'Scoped parent-model');
  assert.deepEqual(conversationHistory(ctx, parent.id).selection?.model, scopedChoice);
  const children = ctx.harnessSessions.list().filter(({ ownerId }) => ownerId === parent.id);
  await Promise.all(children.map(({ id }) => ctx.harnessConversation.currentRun(id)?.result));
  assert.equal(children.length, 2);
  const inherited = children.find(({ title }) => title === 'Inherited child task');
  const explicit = children.find(({ title }) => title === 'Explicit child task');
  assert.ok(inherited);
  assert.ok(explicit);
  assert.deepEqual(conversationHistory(ctx, inherited.id).selection?.model, scopedChoice);
  assert.deepEqual(conversationHistory(ctx, explicit.id).selection?.model, applicationChoice);
  assert.equal(ctx.harnessConversation.info(inherited.id)?.state, 'completed');
  assert.equal(ctx.harnessConversation.info(explicit.id)?.state, 'completed');
  assert.deepEqual(
    toolRecords(conversationHistory(ctx, parent.id).timeline).map(({ content }) => content.state),
    ['finished', 'finished'],
  );

  // The same model ID under a scoped-only provider cannot revive a stale global grant.
  assert.equal(await sendRun(ctx, inherited.id, 'Delegate scoped'), 'Scoped parent-model');
  const [rejected] = toolRecords(conversationHistory(ctx, inherited.id).timeline);
  assert.ok(rejected);
  assert.equal(rejected.content.state, 'error');
  assert.match(JSON.stringify(rejected.content.content), /Invalid arguments for fork/);
  assert.deepEqual(ctx.harnessSessions.descendants([inherited.id]), [inherited.id]);
  assert.deepEqual(ctx.harnessModelPreference.recent(), applicationChoice);
  assert.equal(await sendRun(ctx, sibling.id, 'Use the application model'), 'Mock response');
  assert.deepEqual(conversationHistory(ctx, sibling.id).selection?.model, applicationChoice);
  assert.equal(mock.requests.length, 1);
});

test('a replacement Agent runs within the configured session scope', async (t) => {
  const { app, paths, request } = await fixture(t);
  const file = join(paths.plugins, 'agent-lifetime.log');
  writePlugin(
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
  const configured = await request('/settings', 'PATCH', {
    patches: [
      scopeComposition({
        ['session:' + session.id]: {
          isolate: { harnessAgent: true, agentMarker: true },
          config: [{ id: 'custom-agent', name: '../../plugins/custom-agent/plugin.js', disabled: false }],
        },
      }),
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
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
  const replaced = await request('/settings', 'PATCH', {
    patches: [
      scopeComposition({
        [`workspace:${workspace}`]: {
          isolate: { harnessTools: true, harnessPrompt: true },
          config: [
            { id: 'scoped-tools', name: '@catyugu/mini-harness/tool-registry', disabled: false },
            { id: 'scoped-prompt', name: '@catyugu/mini-harness/scoped-prompt', disabled: false },
          ],
        },
      }),
    ],
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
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

test('existing sessions inherit workspace contributions after the workspace plugin is reactivated', async (t) => {
  const { app, paths, request, mock } = await fixture(t, undefined, (paths) =>
    setWebRequirements(paths, ['harnessWeb']),
  );
  writePlugin(
    paths.plugins,
    'workspace-reload',
    `
export const inject = ['harnessPrompt', 'harnessTools'];
export function apply(ctx) {
  ctx.harnessPrompt.register({ id: 'workspace-reload', order: 500, render: () => '[Workspace contribution]' });
  ctx.harnessTools.register({
    name: 'workspace_contribution', access: 'always', description: 'Workspace contribution', parameters: { type: 'object' },
    async execute() { return { state: 'finished', content: [{ type: 'text', text: 'Workspace contribution' }] }; }
  });
}
`,
  );
  const ctx = app.runtime.ctx;
  const parent = await ctx.harnessSessions.create();
  const child = await ctx.harnessSessions.create({ ownerId: parent.id });
  const scope = 'workspace:' + parent.workspaceId;
  const workspaceKey = ctx.harnessWorkspaces.scope(parent.workspaceId!);
  const childKey = ctx.harnessSessions.runScope(child.id);
  const configured = await request('/settings', 'PATCH', {
    patches: [
      scopeComposition({
        [scope]: {
          config: [
            { id: 'workspace-reload', name: '../../plugins/workspace-reload/plugin.js', disabled: false },
          ],
        },
      }),
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const tools = () => sessionTools(ctx, child.id);
  assert.ok(tools().some(({ name }) => name === 'workspace_contribution'));
  const toggle = (disabled: boolean) =>
    request('/settings', 'PATCH', { patches: [{ id: 'workspace', disabled }] });
  const disabled = await toggle(true);
  assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
  assert.equal(ctx.get('harnessWorkspaces'), undefined);
  assert.throws(() => ctx.harnessSessions.workingDirectory(child.id), /workspace is unavailable/);
  const enabled = await toggle(false);
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
  assert.equal(ctx.harnessWorkspaces.scope(parent.workspaceId!), workspaceKey);
  assert.equal(ctx.harnessSessions.runScope(child.id), childKey);
  assert.ok(tools().some(({ name }) => name === 'workspace_contribution'));
  await sendRun(ctx, child.id, 'Continue after reactivation');
  assert.match(JSON.stringify(mock.requests.at(-1)?.messages), /Workspace contribution/);
});

test('scoped Pi collections override only explicit provider identities and retain shared credentials', async (t) => {
  const { app, paths } = await fixture(t);
  const ctx = app.runtime.ctx;
  const workspace = ctx.harnessWorkspaces.defaultId!;
  const parent = await ctx.harnessSessions.create({ workspaceId: workspace });
  const child = await ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await ctx.harnessSessions.create({ workspaceId: workspace });
  const { id, ...connection } = readProviderConfiguration(paths.home);
  const choice = { provider: id, id: connection.models[0]!.id };
  const pi = (entry: string, name: string) => ({
    id: entry,
    name: '@catyugu/mini-harness/provider-pi',
    config: {
      providers: {
        [id]: {
          ...connection,
          models: [{ ...connection.models[0]!, name, thinkingLevels: { max: 'ultra' } }],
        },
      },
    },
  });
  const workspaceKey = 'workspace:' + workspace;
  const parentKey = 'session:' + parent.id;
  const childKey = 'session:' + child.id;
  await app.runtime.configuration.update([
    scopeComposition({
      [workspaceKey]: { config: [pi('workspace-pi', 'Workspace')] },
      [parentKey]: { config: [pi('parent-pi', 'Ancestor')] },
      [childKey]: { config: [pi('child-pi', 'Child')] },
    }),
  ]);
  const modelName = async (session: string) =>
    (await ctx.harnessProfileScopes.resolve(`session:${session}`)).get('harnessModels')?.resolve(choice)
      ?.capabilities.name;
  assert.equal(ctx.harnessModels.resolve(choice)?.capabilities.name, connection.models[0]!.name);
  assert.equal(await modelName(parent.id), 'Ancestor');
  assert.equal(await modelName(child.id), 'Child');
  assert.equal(await modelName(sibling.id), 'Workspace');
  const parentScope = await ctx.harnessProfileScopes.resolve(`session:${parent.id}`);
  assert.deepEqual(parentScope.get('harnessModels')?.resolve(choice)?.capabilities.thinkingLevels, ['max']);
  assert.deepEqual(ctx.harnessModels.resolve(choice)?.capabilities.thinkingLevels, ['off']);
  assert.equal(
    expectPresent(parentScope.get('harnessModels'), 'scoped catalog')
      .list()
      .filter(({ provider }) => provider === 'openai').length,
    ctx.harnessModels.list().filter(({ provider }) => provider === 'openai').length,
  );
  const admin = ctx.harnessProviderAdministration;
  const provider = expectPresent(
    (await admin.directory()).providers.find((provider) => provider.id === id),
    id,
  );
  await admin.saveProvider({ id, version: provider.version, key: 'scoped-shared-key' });
  await admin.removeProvider({ id, version: provider.version });
  assert.equal(ctx.harnessModels.resolve(choice), undefined);
  assert.equal(await modelName(parent.id), 'Ancestor');
  assert.equal(ctx.harnessCredentials.read('llm-pi-ai/' + id)?.kind, 'api-key');
  await app.runtime.configuration.update([
    scopeComposition({
      [workspaceKey]: { config: [pi('workspace-pi', 'Workspace')] },
      [parentKey]: { config: [pi('parent-pi', 'Ancestor')] },
    }),
  ]);
  assert.equal(await modelName(child.id), 'Ancestor');
});
