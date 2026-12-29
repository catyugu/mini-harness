import {
  scopeComposition,
  expectPresent,
  fixture,
  readProviderConfiguration,
} from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';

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
