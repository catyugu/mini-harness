import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { initializeProfile } from '@mini-harness/host';
import { writeJson } from '@mini-harness/platform/json';
import { getPaths } from '@mini-harness/platform/paths';
import { Context, type Plugin } from '@catyugu/mini-harness/cordis';
import { EntryTree, pluginModule, type EntryOptions } from '@catyugu/mini-harness/cordis-loader';
import { defineConfig } from '@mini-harness/platform/config';
import { type ScopeResolver } from '@mini-harness/scopes';
import { createScopeKey, scopeChainOf, scopeOf, scopeTarget, tagScope } from '@mini-harness/scopes';

const scopePlugin: EntryOptions = {
  id: 'profile-scopes',
  name: '@catyugu/mini-harness/plugins/profile-scopes',
  group: true,
  config: [],
};

function fixture(t: TestContext, modules: Record<string, Plugin>, entries: EntryOptions[] = []) {
  const ctx = new Context();
  const tree = new EntryTree(ctx, async ({ name: module }) => {
    if (modules[module]) return { plugin: modules[module] };
    const namespace = await import(module);
    return { plugin: pluginModule(namespace) };
  });
  ctx.provide('harnessLoader', tree);
  t.after(async () => {
    await tree.close();
    await ctx.fiber.dispose();
  });
  const root = [scopePlugin, ...entries];
  type Groups = Record<string, { isolate?: Record<string, true | string>; config?: EntryOptions[] }>;
  const declaration = (groups: Groups, entries: EntryOptions[]) =>
    entries.map((entry) =>
      entry.id !== scopePlugin.id
        ? entry
        : {
            ...entry,
            config: Object.entries(groups).map(([id, group]) => ({
              id: `profile-scopes/${id}`,
              name: 'cordis:group',
              group: true,
              ...group,
              config: (group.config ?? []).map((child) => ({
                ...child,
                id: `profile-scopes/${id}/${child.id}`,
              })),
            })),
          },
    );
  return {
    ctx,
    tree,
    async start(groups: Groups = {}) {
      assert.deepEqual(await tree.update(declaration(groups, root)), new Map());
    },
    async configure(groups: Groups, entries = root) {
      await tree.update(declaration(groups, entries), () => {});
    },
  };
}

function domain(namespace: string, resolve: ScopeResolver): Plugin.Object {
  return {
    inject: ['harnessProfileScopes'],
    apply(ctx) {
      ctx.harnessProfileScopes.register(ctx, namespace, resolve);
    },
  };
}

const greeting: Plugin.Object<{ value: string; fail?: boolean }> = {
  apply(ctx, { value, fail }) {
    if (fail) throw new Error('Scoped setup failed');
    ctx.provide('greeting', value);
  },
};

const replacement = (value: string, fail = false) => ({
  isolate: { greeting: true as const },
  config: [{ id: 'greeting', name: 'greeting', config: { value, fail } }],
});

test('scope groups inherit the nearest configured ancestor and roll back a failed replacement', async (t) => {
  const workspace = createScopeKey();
  const parent = createScopeKey(() => workspace);
  const child = createScopeKey(() => parent);
  const sibling = createScopeKey(() => workspace);
  const keys = new Map([
    ['parent', parent],
    ['child', child],
    ['sibling', sibling],
  ]);
  const { ctx, tree, start, configure } = fixture(
    t,
    {
      greeting,
      checked: {
        Config: defineConfig({
          type: 'object',
          properties: { expected: { type: 'string' } },
          required: ['expected'],
        }),
        inject: ['greeting'],
        apply(ctx: Context, config: Record<string, unknown>) {
          if (config.expected !== ctx.get('greeting')) throw new Error('Wrong inherited greeting');
        },
      },
      workspace: domain('workspace', (id) => (id === 'one' ? { key: workspace } : undefined)),
      session: domain('session', (id) => {
        const key = keys.get(id);
        return key && { key, parent: id === 'child' ? 'session:parent' : 'workspace:one' };
      }),
    },
    [
      { id: 'workspace', name: 'workspace' },
      { id: 'session', name: 'session' },
    ],
  );
  ctx.provide('greeting', 'root');
  await start();
  const configured = {
    'workspace:one': replacement('workspace'),
    'session:parent': replacement('parent'),
    'session:child': {
      config: [{ id: 'check', name: 'checked', config: { expected: 'parent' } }],
    },
  };
  await configure(configured);
  const scopes = ctx.harnessProfileScopes;
  const childContext = () => scopes.context('session:child');
  assert.equal(childContext().get('greeting'), 'parent');
  assert.equal(scopeOf(childContext()), child);
  assert.deepEqual(scopes.address('session:child'), ['workspace:one', 'session:parent', 'session:child']);
  assert.equal(scopes.context('session:sibling').get('greeting'), 'workspace');
  assert.equal(ctx.get('greeting'), 'root');
  assert.equal(tree.get('profile-scopes/session:child/check')?.active, true);
  await assert.rejects(
    configure({ ...configured, 'session:parent': replacement('broken', true) }),
    /Scoped setup failed/,
  );
  assert.equal(childContext().get('greeting'), 'parent');
  assert.equal(tree.get('profile-scopes/session:child/check')?.active, true);

  await assert.rejects(
    configure({
      ...configured,
      'session:child': { config: [{ id: 'check', name: 'checked', config: { expected: 'root' } }] },
    }),
    /Wrong inherited greeting/,
  );
  await configure({ 'workspace:one': configured['workspace:one'], 'session:parent': {} });
  assert.equal(tree.get('profile-scopes/session:parent/greeting'), undefined);
  assert.equal(childContext().get('greeting'), 'workspace');
  await configure({ 'workspace:one': { isolate: { greeting: true as const } } });
  assert.equal(childContext().get('greeting'), undefined);
  await configure({});
  assert.equal(childContext().get('greeting'), 'root');
});

test('late members and namespace owners mount configured descendants without remounting siblings', async (t) => {
  const beta = createScopeKey();
  const task = createScopeKey();
  const resources = new Map([['beta', beta]]);
  const effects: string[] = [];
  const configured = {
    'project:alpha': { config: [{ id: 'nested', name: 'nested' }] },
    'project:beta': replacement('sibling'),
    'task:child': { isolate: { greeting: true as const }, config: [{ id: 'local', name: 'local' }] },
  };
  const source: EntryOptions = { id: 'source', name: 'source' };
  const { ctx, tree, start, configure } = fixture(
    t,
    {
      source: domain('project', (id) => {
        const key = resources.get(id);
        return key && { key };
      }),
      nested: domain('task', (id) => (id === 'child' ? { key: task, parent: 'project:alpha' } : undefined)),
      greeting,
      local: {
        inject: ['harnessProfileScopes'],
        async apply(owner) {
          await assert.rejects(
            owner.harnessProfileScopes.resolve('task:child'),
            /cannot wait for scope composition/,
          );
          await owner.harnessProfileScopes.changed('task:child');
          owner.provide('greeting', 'nested');
          effects.push('mounted');
          return async () => {
            await owner.harnessProfileScopes.changed('task:child');
            effects.push('disposed');
          };
        },
      },
    },
    [source],
  );
  await start(configured);
  const scopes = ctx.harnessProfileScopes;
  const model = () => scopes.context('task:child').get('greeting');
  const sibling = tree.get('profile-scopes/project:beta/greeting');
  await assert.rejects(scopes.resolve('project:alpha'), /Plugin scope not found/);
  assert.equal(tree.get('profile-scopes/task:child/local'), undefined);

  // A membership notification can arrive while another Loader turn is active.
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocking = tree.run(async () => {
    enter();
    await hold;
  });
  await entered;
  resources.set('alpha', createScopeKey());
  const changed = scopes.changed('project:alpha');
  const ready = scopes.resolve('task:child');
  const settled = Promise.all([blocking, changed, ready]);
  release();
  await settled;
  await assert.rejects(scopes.resolve('task:child', AbortSignal.abort(new Error('Cancelled'))), /Cancelled/);
  assert.equal(model(), 'nested');
  assert.deepEqual(effects, ['mounted']);
  assert.equal(tree.get('profile-scopes/project:beta/greeting'), sibling);

  resources.delete('alpha');
  await scopes.changed('project:alpha');
  assert.equal(tree.get('profile-scopes/task:child/local'), undefined);
  assert.deepEqual(effects, ['mounted', 'disposed']);
  assert.equal(tree.get('profile-scopes/project:beta/greeting'), sibling);

  resources.set('alpha', createScopeKey());
  await scopes.changed('project:alpha');
  assert.equal(model(), 'nested');
  await configure(configured, [scopePlugin, { ...source, disabled: true }]);
  assert.equal(tree.get('profile-scopes/task:child/local'), undefined);
  assert.deepEqual(effects, ['mounted', 'disposed', 'mounted', 'disposed']);
  await configure(configured);
  assert.equal(model(), 'nested');
});

test(
  'a lazy scope lifecycle cannot change the Profile through another service',
  { timeout: 5000 },
  async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'mini-scope-lifecycle-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const paths = getPaths(home, { MINI_HARNESS_HOME: home });
    const file = join(initializeProfile('test', paths), 'cordis.patch.yml');
    const records = new Map<string, object>();
    const effects: string[] = [];
    const { ctx, tree } = fixture(
      t,
      {
        source: domain('resource', (id) => {
          const key = records.get(id);
          return key && { key };
        }),
        profileWriter: {
          inject: ['harnessProfile'],
          apply(owner) {
            owner.provide('profileWriter', () => owner.harnessProfile.update([]));
          },
        },
        scoped: {
          inject: ['profileWriter'],
          async apply(owner) {
            const write: () => Promise<unknown> = owner.get('profileWriter');
            await assert.rejects(write(), /cannot wait for its own Profile update/);
            effects.push('activated');
            return async () => {
              await assert.rejects(write(), /cannot wait for its own Profile update/);
              effects.push('disposed');
            };
          },
        },
      },
      [
        { id: 'source', name: 'source' },
        { id: 'writer', name: 'profileWriter' },
      ],
    );
    writeJson(file, [
      {
        insert: [
          {
            ...scopePlugin,
            config: [
              {
                id: 'resource:one',
                name: 'cordis:group',
                group: true,
                config: [{ id: 'scoped', name: 'scoped' }],
              },
            ],
          },
          { id: 'source', name: 'source' },
          { id: 'writer', name: 'profileWriter' },
        ],
      },
    ]);
    await tree.update([
      {
        id: '@profile',
        name: '@catyugu/mini-harness/plugins/profile-include',
        config: { file, patches: [] },
      },
    ]);
    records.set('one', createScopeKey());
    await ctx.harnessProfileScopes.changed('resource:one');
    assert.equal(tree.get('profile-scopes/resource:one/scoped')?.active, true);
    records.delete('one');
    await ctx.harnessProfileScopes.changed('resource:one');
    assert.deepEqual(effects, ['activated', 'disposed']);
  },
);

test('runtime parent rebinding is acyclic and existing event targets use current ancestry', () => {
  const ctx = new Context();
  const left = createScopeKey();
  const right = createScopeKey();
  let parent = left;
  const child = createScopeKey(() => parent);
  const event = Symbol('scope-event');
  const seen: string[] = [];
  tagScope(ctx.extend(), left).on(event, () => seen.push('left'));
  tagScope(ctx.extend(), right).on(event, () => seen.push('right'));
  const target = scopeTarget(ctx, child);
  target.emit(target, event);
  parent = right;
  target.emit(target, event);
  assert.deepEqual(seen, ['left', 'right']);
  assert.deepEqual(scopeChainOf(child), [child, right]);
});
