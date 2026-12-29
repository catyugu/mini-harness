import { sendRun, toolRecords, fixture, waitUntil } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defineTool } from '@mini-harness/tools';
import type { StreamEvent } from '@mini-harness/conversation-stream';

test('foreground tool records preserve replay and detail boundaries when presentation unloads', async (t) => {
  const { app, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Done' : { tool: 'preview', args: { query: 'example' } },
  );
  const ctx = app.runtime.ctx;

  const { promise: hold, resolve: finish } = Promise.withResolvers<void>();
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'preview',
        access: 'always',
        description: 'Return synthetic preview metadata',
        parameters: { type: 'object' },
        async execute(_args, { update }) {
          update({
            content: [{ type: 'text', text: 'Progress' }],
          });
          await hold;
          update({ content: [{ type: 'text', text: 'Progress after unload' }] });
          return {
            state: 'finished',
            content: [{ type: 'text', text: 'Result' }],
            details: { count: 1 },
          };
        },
      }),
    ),
  );
  const { id } = await ctx.harnessSessions.create();
  const events: StreamEvent[] = [];
  const work = sendRun(ctx, id, 'Preview a result', (event) => events.push(event));
  try {
    await waitUntil(
      () => ctx.harnessConversation.snapshot(id).records,
      (records) => records.some(({ content }) => JSON.stringify(content).includes('Progress')),
    );
    const active = (await request('/sessions/' + id + '/history')).body;
    assert.equal(active.records.length, 1);
    assert.match(JSON.stringify(active.records[0]), /Progress/);
    await app.runtime.configuration.update([{ id: 'tool-presentation', disabled: true }]);
    t.after(
      ctx.on('tool-presentation/content', ({ content }) => {
        Reflect.set(content, 'length', 0);
        throw new Error('Broken presentation hook');
      }),
    );
    finish();
    assert.equal(await work, 'Done');
    const { status, body: saved } = await request('/sessions/' + id + '/history');
    assert.equal(status, 200);
    assert.deepEqual(toolRecords(saved.timeline), []);
    await app.runtime.configuration.update([{ id: 'tool-presentation', disabled: false }]);
    const [result] = toolRecords(ctx.harnessConversation.history(id).timeline);
    assert.ok(result);
    assert.equal(result.id, active.records[0]?.id);
    assert.deepEqual(result.content.arguments, { query: 'example' });
    assert.deepEqual(result.content.details, { count: 1 });
    assert.deepEqual(result.content.content, [{ type: 'text', text: 'Result' }]);
    assert.deepEqual(
      events.flatMap((event) => (event.type === 'branch' ? toolRecords(event.entries) : [])),
      [],
    );
    assert.deepEqual(saved.records, []);
    assert.doesNotMatch(JSON.stringify(events), /Progress after unload/);
  } finally {
    finish();
    await work.catch(() => {});
  }
});
