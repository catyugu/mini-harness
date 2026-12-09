import { sessionEvent } from '@mini-harness/conversation-execution/api';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { runTool } from '@mini-harness/tools/execution';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import { seedInboxPause, sendRun } from '../support/runs.ts';
import { createMiniHarnessServer } from '../support/profile.ts';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';

test('Background recovers unfinished work and delivers only missed durable reports', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  let app = await createMiniHarnessServer(paths);
  t.after(async () => {
    await app.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const { harnessSessions: sessions, harnessConversationExecution: execution } = app.runtime.ctx;
  const { id } = await sessions.create();
  seedInboxPause(sessions.log(id));
  const text = 'x'.repeat(1024 * 1024);
  sessions.log(id).append({
    type: 'plugin-record',
    namespace: 'background/output',
    category: 'execution',
    key: 'already-delivered',
    data: {
      cursor: text.length,
      truncated: false,
      chunks: [{ start: 0, end: text.length, channel: 'stdout', text }],
    },
  });
  for (const [workId, state] of [
    ['already-delivered', 'completed'],
    ['lost', 'queued'],
  ] as const) {
    sessions.log(id).append({
      type: 'plugin-record',
      namespace: 'background/work',
      category: 'execution',
      key: workId,
      data: {
        id: workId,
        tool: 'fixture',
        name: 'Fixture',
        arguments: {},
        state,
        createdAt: new Date().toISOString(),
        cancellationRequested: false,
        outputCursor: state === 'completed' ? text.length : 0,
      },
    });
  }
  execution.postEvent(id, {
    namespace: 'background',
    key: 'already-delivered:settled',
    title: 'Background task finished',
    text: 'Original delivery',
  });

  for (let restart = 0; restart < 2; restart++) {
    await app.close();
    app = await createMiniHarnessServer(paths);
    const { harnessSessions, harnessTasks, harnessConversationExecution } = app.runtime.ctx;
    assert.deepEqual(harnessTasks.list(), []);
    if (restart === 1) {
      const control = expectPresent(
        app.runtime.ctx.harnessTools
          .list({ resourceId: id })
          .find(({ name }) => name === 'background_control'),
        'background control',
      );
      const read = fs.readSync;
      let bytes = 0;
      const spy = t.mock.method(fs, 'readSync', ((...args: [number, Buffer, number, number, number]) => {
        const count = read(...args);
        bytes += count;
        return count;
      }) as typeof read);
      syncBuiltinESMExports();
      try {
        const listed = await runTool(control, 'history-list', { action: 'list' });
        assert.match(JSON.stringify(listed.content), /already-delivered/);
        assert.ok(bytes > 0 && bytes < text.length, 'cold history list reads summaries only');
        const beforeOutput = bytes;
        const output = await runTool(control, 'read-output', {
          action: 'output',
          workId: 'already-delivered',
          cursor: text.length - 4,
        });
        assert.match(JSON.stringify(output.content), /xxxx/);
        assert.ok(bytes >= beforeOutput + text.length, 'output request reads the selected stream');
      } finally {
        spy.mock.restore();
        syncBuiltinESMExports();
      }
    }
    assert.deepEqual(harnessConversationExecution.queue(id), []);
    assert.deepEqual(
      harnessSessions.inspectLog(id, (log) =>
        log.branch().flatMap((entry) => sessionEvent(entry)?.key ?? []),
      ),
      ['already-delivered:settled', 'lost:settled'],
    );
    const records = harnessSessions.pluginRecords<{ id: string; state: string }>(id, 'background/work');
    assert.deepEqual(
      records.map(({ data }) => [data.id, data.state]),
      [
        ['already-delivered', 'completed'],
        ['lost', 'interrupted'],
      ],
    );
  }
});

test('Background can wait and cancel independently with Subagents disabled', async (t) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { app, request } = await fixture(t, async ({ messages }) => {
    if (messages.at(-1)?.role !== 'tool')
      return { tool: 'start_background', args: { tool: 'fixture_work', arguments: {} } };
    await held;
    return 'Started';
  });
  const ctx = app.runtime.ctx;
  await app.runtime.configuration.update([{ id: 'subagents', disabled: true }]);
  ctx.harnessTools.register({
    name: 'fixture_work',
    access: 'normal',
    description: 'Produce output until cancelled',
    parameters: { type: 'object' },
    tags: ['background'],
    async execute(_, { signal, write }) {
      write('Still running', 'stdout');
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  });
  const { id } = await ctx.harnessSessions.create();
  const { harnessConversationExecution: execution } = ctx;
  const stopped = assert.rejects(sendRun(ctx, id, 'Start work'), /Stopped by the user/);
  const route = '/sessions/' + id + '/background';
  let workId: string;
  try {
    const [work] = await waitUntil(
      async () => (await request(route)).body,
      (items) => items[0]?.outputCursor > 0,
    );
    workId = work.id;
    const active = expectPresent(execution.currentRun(id), 'active run');
    assert.equal(execution.stop(id, active.id), true);
    await stopped;
  } finally {
    release();
  }
  const { body: output } = await request(route + '/' + workId + '/output?after=6');
  assert.equal(output.chunks[0]?.text, 'running');

  const control = expectPresent(
    ctx.harnessTools.list({ resourceId: id }).find(({ name }) => name === 'background_control'),
    'background control',
  );
  const waiting = runTool(control, 'wait', { action: 'wait', workId });
  assert.deepEqual((await request(route + '/' + workId, 'DELETE')).body, { cancelled: true });
  const result = await waiting;
  const [part] = result.content;
  assert.ok(part?.type === 'text');
  assert.equal(JSON.parse(part.text).state, 'cancelled');
  assert.equal(
    ctx.harnessConversationExecution.hasEvent(id, { namespace: 'background', key: workId + ':settled' }),
    true,
  );
});
