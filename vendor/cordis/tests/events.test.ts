import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '../src/index.ts';

test('a running config update skips a listener removed by an earlier hook', async () => {
  const context = new Context();
  const visits: string[] = [];
  const fiber = await context.plugin({
    apply(ctx) {
      const remove = ctx.on('internal/update', () => {
        visits.push('removed');
      });
      ctx.on(
        'internal/update',
        async (_config, next) => {
          await Promise.resolve();
          remove();
          await next();
        },
        { prepend: true },
      );
    },
  });
  await fiber.update({});
  assert.deepEqual(visits, []);
  await fiber.dispose();
});

test('event dispatch preserves prepend and registration order and skips removed listeners after awaiting', async () => {
  const context = new Context();
  const event = Symbol('test');
  const visits: string[] = [];
  const included = context.extend();
  const excluded = context.extend();
  const scope = context.extend({ [Context.filter]: (listener: Context) => listener === included });
  const remove = included.on(event, () => {
    visits.push('removed');
  });
  excluded.on(event, () => {
    visits.push('excluded');
  });
  excluded.on(
    event,
    () => {
      visits.push('global');
    },
    { global: true },
  );
  included.on(
    event,
    async () => {
      visits.push('first');
      await Promise.resolve();
      remove();
    },
    { prepend: true },
  );
  assert.equal(context.events.listeners(event, scope).length, 3);
  await context.serial(scope, event);
  assert.deepEqual(visits, ['first', 'global']);
  visits.length = 0;
  context.emit(scope, event);
  assert.deepEqual(visits, ['first', 'global']);
});
