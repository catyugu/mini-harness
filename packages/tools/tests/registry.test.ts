import { runTool, toolAvailable } from '../src/execution.ts';
import { Context } from 'mini-harness/cordis';
import toolsPlugin from '../src/manifest.ts';
import { createScopeKey, tagScope } from '@mini-harness/plugin-api/scopes';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from 'typebox';
import { defineTool } from '../src/api.ts';

test('standalone tools support scoped replacement and restore inheritance on withdrawal', async () => {
  const parent = createScopeKey();
  const child = createScopeKey(() => parent);
  const context = new Context();
  await context.plugin(toolsPlugin);
  const registry = context.harnessTools;
  const scoped = tagScope(context.extend(), parent).harnessTools;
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
  registry.register(make('application'));
  assert.deepEqual(registry.list({ resourceId: 'resource' }), []);
  const original = registry.list({ scope: child })[0];
  assert.deepEqual((await runTool(original, 'base', {})).content, [{ type: 'text', text: 'application' }]);
  const remove = scoped.register(make('scoped'));
  assert.throws(() => scoped.register(make('duplicate')), /Duplicate entry in scope/);
  assert.equal(toolAvailable(original), false);
  assert.throws(() => runTool(original, 'old', {}), /no longer available/);
  const replacement = registry.list({ scope: child })[0];
  assert.deepEqual((await runTool(replacement, 'call', {})).content, [{ type: 'text', text: 'scoped' }]);
  assert.equal(registry.list()[0].description, 'application');
  remove();
  assert.throws(() => runTool(replacement, 'disposed', {}), /no longer available/);
  assert.equal(registry.list({ scope: child })[0].description, 'application');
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
    unregister = plugin.harnessTools.register(
      defineTool({
        name: 'inspect',
        access: 'always',
        description: 'Inspect',
        parameters: Type.Object({}),
        async execute(_args, { signal }) {
          signal.addEventListener('abort', () => cancelled.resolve(), { once: true });
          started.resolve();
          await hold.promise;
          signal.throwIfAborted();
          return { state: 'finished', content: [] };
        },
      }),
    );
  });
  try {
    await provider;
    const tool = ctx.harnessTools.list()[0];
    const pending = assert.rejects(runTool(tool, 'test', {}), { name: 'AbortError' });
    await started.promise;
    try {
      unregister();
      await cancelled.promise;
      assert.equal(released, false);
      assert.equal(toolAvailable(tool), false);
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
    const tool = ctx.harnessTools.list({ resourceId: 'resource' })[0];
    const pending = runTool(tool, 'pending', {});
    await entered.promise;
    allowed = false;
    assert.deepEqual(ctx.harnessTools.list({ resourceId: 'resource' }), []);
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
      const dispose = target.ctx.harnessTools.register(
        defineTool({
          name: 'temporary',
          access: 'always',
          description: 'Temporary',
          parameters: Type.Object({}),
          async execute() {
            return { state: 'finished', content: [] };
          },
        }),
        provider.ctx,
      );
      const selected = ctx.harnessTools.list()[0];
      assert.equal(toolAvailable(selected), true);
      await (unloadProvider ? provider : target).dispose();
      assert.deepEqual(ctx.harnessTools.list(), []);
      assert.equal(toolAvailable(selected), false);
      dispose();
      await (unloadProvider ? target : provider).dispose();
    }
  } finally {
    await tools.dispose();
  }
});
