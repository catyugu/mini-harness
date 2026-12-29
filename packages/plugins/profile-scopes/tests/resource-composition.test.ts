import { scopeDeclarations } from './scope-declarations.ts';
import {
  scopeComposition,
  setWebRequirements,
  toolRecords,
  sendRun,
  sessionTool,
  sessionTools,
  expectPresent,
  writePlugin,
  fixture,
} from '@mini-harness/test-support';
import { runTool } from '@mini-harness/tool-invocation';
import { Context } from '@mini-harness/cordis';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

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

test('scoped plugins inherit services and contributions and release their own resources', async (t) => {
  const { app, paths, root, request, mock } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Finished greeting' : { tool: 'scoped_greeting', args: {} },
  );
  const scopedGreetingEntry = writePlugin(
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
  const workspaceGreetingEntry = writePlugin(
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
      config: [{ ...workspaceGreetingEntry, disabled: false }],
    },
    [sessionKey]: {
      config: [{ ...scopedGreetingEntry, id: 'scoped-tool', disabled: false }],
    },
  };
  await request.configure([scopeComposition(scopes)]);
  const catalog = await request.expect(200, '/plugins', 'GET');
  assert.ok(
    !catalog.body.some(({ id }: { id: string }) => id === 'workspace-greeting' || id === 'scoped-tool'),
  );
  assert.equal(existsSync(cleaned), false);
  const operation = (key: string, action = 'greet') =>
    '/workspace-greeting/' + key.slice('workspace:'.length) + '/' + action;
  const created = await request.expect(200, operation(workspaceKey, 'start'), 'POST', {});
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
  await request.expect(404, operation('workspace:' + workspace.id), 'POST', {});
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
  const tool = sessionTool(app.runtime.ctx, child.id, 'scoped_greeting');
  assert.match(JSON.stringify(await runTool(tool, 'scope', {})), new RegExp(parent.id));
  assert.equal(await sendRun(app.runtime.ctx, parent.id, 'Run scoped greeting'), 'Finished greeting');
  const saved = (await request('/sessions/' + parent.id + '/history')).body;
  assert.deepEqual(
    expectPresent(toolRecords(saved.timeline)[0], 'persisted tool result').content.content?.[0],
    { type: 'text', text: 'Greeting returned.' },
  );
  assert.ok(JSON.stringify(mock.requests).includes(parent.workspaceId + ':' + parent.id));

  const rejected = await request.configure(
    [
      scopeComposition({
        ...scopes,
        [workspaceKey]: {
          ...scopes[workspaceKey],
          config: [{ ...workspaceGreetingEntry, disabled: false, config: { fail: true } }],
        },
      }),
    ],
    400,
  );
  assert.match(rejected.body.error, /workspace-greeting: Scoped setup failed/);
  assert.ok(names(child.id).includes('scoped_greeting'));
  const removed = await request.expect(200, '/workspaces/' + parent.workspaceId, 'DELETE');
  assert.ok(removed.body.deleted.includes(created.body.id));
  assert.equal(readFileSync(cleaned, 'utf8'), 'released\nreleased\n');
  assert.deepEqual(scopeDeclarations(app.runtime.settings), []);
  assert.equal(existsSync(instance), false);
  await request.expect(404, operation(workspaceKey), 'POST', {});
  assert.ok(names(outside.id).includes('read'));
});

test('existing sessions inherit workspace contributions after the workspace plugin is reactivated', async (t) => {
  const { app, paths, request, mock } = await fixture(t, undefined, (paths) =>
    setWebRequirements(paths, ['harnessWeb']),
  );
  const workspaceReloadEntry = writePlugin(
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
  await request.configure([
    scopeComposition({
      [scope]: {
        config: [{ ...workspaceReloadEntry, disabled: false }],
      },
    }),
  ]);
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
