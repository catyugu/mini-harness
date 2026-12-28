import { runTool } from '@mini-harness/tool-invocation';
import { Context } from '@mini-harness/cordis';
import toolsPlugin from '../src/index.ts';
import { createScopeKey, tagScope } from '@mini-harness/scopes';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from 'typebox';
import { defineTool, type ServiceLookup } from '@mini-harness/tools';

const make = (text: string) =>
  defineTool({
    name: 'inspect',
    access: 'always',
    description: text,
    parameters: Type.Object({}),
    async execute() {
      return { state: 'finished', content: [{ type: 'text', text }] };
    },
  });

test('caller layers select visible tools in order and invalidate superseded bindings', async () => {
  const parent = createScopeKey();
  const child = createScopeKey(() => parent);
  const context = new Context();
  await context.plugin(toolsPlugin);
  const registry = context.harnessTools;
  const owner = tagScope(context.extend(), parent);
  const scoped = owner.harnessTools;
  const target = tagScope(owner.isolate('harnessToolPolicy'), child);
  const tools = target.harnessTools;
  registry.register(make('application'));
  assert.deepEqual(registry.list('resource'), []);
  const original = tools.list()[0];
  assert.ok(original);
  assert.deepEqual((await runTool(original, 'base', {})).content, [{ type: 'text', text: 'application' }]);
  const remove = scoped.register(make('scoped'));
  assert.throws(() => scoped.register(make('duplicate')), /Duplicate entry in scope/);
  assert.equal(original.binding.available(), false);
  await assert.rejects(runTool(original, 'old', {}), /no longer available/);
  const replacement = tools.list()[0];
  assert.ok(replacement);
  assert.deepEqual((await runTool(replacement, 'call', {})).content, [{ type: 'text', text: 'scoped' }]);
  assert.equal(registry.list()[0]?.description, 'application');
  remove();
  await assert.rejects(runTool(replacement, 'disposed', {}), /no longer available/);
  assert.equal(tools.list()[0]?.description, 'application');

  target.provide('harnessToolPolicy', () => true);
  registry.register({ ...make('second'), name: 'second' });
  scoped.register({ ...make('local'), name: 'local' });
  let visible = true;
  let lookup!: ServiceLookup;
  scoped.register({
    name: 'inspect',
    visible: (id, get) => visible && id === 'resource' && !!get('harnessToolPolicy'),
    resolve(id, get) {
      lookup = get;
      assert.equal(id, 'resource');
      assert.equal(get('harnessToolPolicy'), target.get('harnessToolPolicy'));
      return { ...make('factory'), access: 'normal' };
    },
  });
  assert.equal(tools.list()[0]?.description, 'application');
  const selected = tools.list('resource');
  assert.deepEqual(
    selected.map((tool) => tool.description),
    ['factory', 'second', 'local'],
  );
  const [factory] = selected;
  assert.ok(factory);
  target.set('harnessToolPolicy', (_, tool) => tool.access === 'always');
  assert.equal(factory.binding.allowed(), false);
  assert.equal(lookup('harnessToolPolicy')?.('resource', factory), false);
  assert.deepEqual(
    tools.list('resource').map((tool) => tool.name),
    ['second', 'local'],
  );
  assert.equal((await runTool(factory, 'denied', {})).state, 'denied');
  visible = false;
  assert.equal(tools.list('resource')[0]?.description, 'application');
  await assert.rejects(runTool(factory, 'hidden', {}), /no longer available/);
});

test('unregister cancels immediately and provider disposal drains before resource cleanup', async () => {
  const ctx = new Context();
  const tools = ctx.plugin(toolsPlugin);
  await tools;
  const started = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  const hold = Promise.withResolvers<void>();
  let released = false;
  let unregister!: () => void;
  const provider = ctx.inject(['harnessTools'], (plugin) => {
    plugin.effect(() => () => {
      released = true;
    });
    unregister = plugin.harnessTools.register({
      ...make('Inspect'),
      async execute(_args, { signal }) {
        signal.addEventListener('abort', () => cancelled.resolve(), { once: true });
        started.resolve();
        await hold.promise;
        signal.throwIfAborted();
        return { state: 'finished', content: [] };
      },
    });
  });
  try {
    await provider;
    const tool = ctx.harnessTools.list()[0];
    assert.ok(tool);
    const pending = assert.rejects(runTool(tool, 'test', {}), { name: 'AbortError' });
    await started.promise;
    try {
      unregister();
      await cancelled.promise;
      assert.equal(released, false);
      assert.equal(tool.binding.available(), false);
      assert.deepEqual(ctx.harnessTools.list(), []);
    } finally {
      const unload = provider.dispose();
      assert.equal(released, false);
      hold.resolve();
      await unload;
    }
    await pending;
    assert.equal(released, true);
  } finally {
    await tools.dispose();
  }
});

test('tool admission applies to discovery, stale selections and resumed calls', async () => {
  const ctx = new Context();
  const fiber = ctx.plugin(toolsPlugin);
  await fiber;
  let allowed = true;
  ctx.provide('harnessToolPolicy', () => allowed);
  let effects = 0;
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const remove = ctx.harnessTools.register(
    defineTool({
      name: 'modify',
      access: 'normal',
      description: 'Modify a resource',
      parameters: Type.Object({}),
      async execute(_args, { assertAllowed }) {
        entered.resolve();
        await resume.promise;
        assertAllowed();
        effects++;
        return { state: 'finished', content: [] };
      },
    }),
  );
  try {
    const tool = ctx.harnessTools.list('resource')[0];
    assert.ok(tool);
    const pending = runTool(tool, 'pending', {});
    await entered.promise;
    allowed = false;
    assert.deepEqual(ctx.harnessTools.list('resource'), []);
    assert.equal((await runTool(tool, 'stale', {})).state, 'denied');
    resume.resolve();
    assert.equal((await pending).state, 'denied');
    assert.equal(effects, 0);
  } finally {
    resume.resolve();
    remove();
    await fiber.dispose();
  }
});

test('a contribution to another Fiber is withdrawn when either owner ends', async () => {
  const ctx = new Context();
  const tools = ctx.plugin(toolsPlugin);
  await tools;
  try {
    for (const unloadProvider of [true, false]) {
      const provider = ctx.plugin(() => {});
      const target = ctx.inject(['harnessTools'], () => {});
      await Promise.all([provider, target]);
      const dispose = target.ctx.harnessTools.register(make('Temporary'), provider);
      const selected = ctx.harnessTools.list()[0];
      assert.ok(selected);
      assert.equal(selected.binding.available(), true);
      await (unloadProvider ? provider : target).dispose();
      assert.deepEqual(ctx.harnessTools.list(), []);
      assert.equal(selected.binding.available(), false);
      dispose();
      await (unloadProvider ? target : provider).dispose();
    }
  } finally {
    await tools.dispose();
  }
});
