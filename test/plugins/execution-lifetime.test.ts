import { bootProfile } from '@mini-harness/profile';
import { historicalMessage, seedInboxPause } from '../support/runs.ts';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
import type { RunExecutionInput } from '@mini-harness/conversation';
import { createFixturePaths } from '../support/mock-provider.ts';
import { startTestProfile } from '../support/profile.ts';
import { expectPresent } from '../support/required.ts';

const base = [
  { id: 'profile-scopes', name: '@catyugu/mini-harness/scopes/profile-scopes' },
  { id: 'workspaces', name: '@catyugu/mini-harness/workspaces/host' },
  { id: 'session-fs', name: '@catyugu/mini-harness/session-fs' },
  { id: 'sessions', name: '@catyugu/mini-harness/sessions/host' },
  { id: 'tasks', name: '@catyugu/mini-harness/tasks/host' },
  { id: 'conversation-runtime', name: '@catyugu/mini-harness/conversation/runtime' },
];

test(
  'unloading a strategy cancels its task wait, then revokes its submissions after cleanup',
  { timeout: 15000 },
  async (t) => {
    const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
    const app = await startTestProfile(paths, 'execution-lifetime', base);
    const { harnessSessions: sessions, harnessTasks: tasks, harnessConversation: execution } = app.ctx;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let capture!: (input: { input: RunExecutionInput; records: RecordPublisher }) => void;
    const entered = new Promise<{ input: RunExecutionInput; records: RecordPublisher }>((resolve) => {
      capture = resolve;
    });
    const child = tasks.start({ owner: 'independent' }, () => hold);
    const answer = {
      role: 'assistant',
      timestamp: 1,
      stopReason: 'stop',
      content: [{ type: 'text', text: 'Saved during cleanup' }],
    } as const;
    const strategy = app.ctx.plugin({
      provide: ['harnessRunExecution'],
      inject: ['harnessConversation'],
      apply(ctx) {
        ctx.provide('harnessRunExecution', {
          async execute(_scope, id, input) {
            await input.advance();
            const records = ctx.harnessConversation.records(id);
            capture({ input, records });
            try {
              await input.task.waitFor(child.id);
              assert.fail('Waiting succeeded after the strategy was unloaded');
            } finally {
              sessions
                .records(id, records.owner)
                .append({ saved: true }, { id: 'live', kind: 'note', title: 'Saved' });
              input.assistant({ ...answer, content: [...answer.content] });
            }
          },
        });
      },
    });
    t.after(async () => {
      release();
      await child.result;
      await strategy.dispose();
      await app.close();
      rmSync(root, { recursive: true, force: true });
    });

    await strategy;
    const { id } = await sessions.create();
    execution.send(id, { message: 'Wait for work', origin: { source: 'user' } });
    const run = expectPresent(execution.currentRun(id), 'current run');
    const { input, records } = await entered;
    assert.equal(run.snapshot().state, 'waiting');
    const content = { text: 'Published' };
    const cursor = execution.snapshot(id).sequence;
    records.set({
      id: 'live',
      kind: 'note',
      title: 'Live',
      content,
    });
    content.text = 'Changed by producer';
    const snapshot = execution.snapshot(id);
    assert.deepEqual(snapshot.records[0]?.content, { text: 'Published' });
    assert.equal(Reflect.set(snapshot.records[0]!, 'content', {}), false);
    assert.equal(Reflect.set(snapshot.records[0]!.content as object, 'text', 'Changed by reader'), false);
    execution.watch(id, cursor, snapshot.epoch, (event) => {
      assert.ok(event.type === 'record-update' && event.operation === 'set');
      assert.strictEqual(event.record, snapshot.records[0]);
    })();
    const abort = AbortSignal.timeout(5000);
    await Promise.race([
      strategy.dispose(),
      new Promise<never>((_, reject) =>
        abort.addEventListener('abort', () => reject(abort.reason), { once: true }),
      ),
    ]);
    await assert.rejects(run.result, (reason) => reason === input.task.signal.reason);
    assert.equal(run.snapshot().state, 'cancelled');
    assert.equal(execution.result(id, run.id)?.run.cancellationReason, undefined);
    assert.equal(child.snapshot().state, 'running');
    assert.equal(
      execution.history(id).timeline.filter(({ type, id }) => type === 'record' && id === 'live').length,
      1,
    );
    assert.throws(() => records.append('live', 'text', 'Late record output'));
    const leafId = sessions.log(id).leafId;
    assert.equal(execution.result(id, run.id)?.run.assistantEntryId, leafId);
    const saved = execution.history(id)?.timeline.find(({ id }) => id === leafId);
    assert.ok(saved?.type === 'message' && saved.role === 'assistant');
    assert.deepEqual(saved.content, answer.content);
    assert.throws(() => input.assistant({ ...answer, content: [] }), /strategy has finished/);
    assert.throws(
      () =>
        input.bindToolExecution('late', undefined)(
          {
            toolCallId: 'late',
            toolName: 'fixture',
            timestamp: 2,
            state: 'cancelled',
            content: [],
          },
          input.task.signal,
        ),
      /strategy has finished/,
    );
    assert.throws(() => input.emit({ type: 'delta', text: 'Late output' }), /strategy has finished/);
    assert.equal(sessions.log(id).leafId, leafId);
    assert.equal(execution.snapshot(id).summary.task, undefined);
    assert.deepEqual(execution.snapshot(id).records, []);
    assert.equal(execution.snapshot(id).partial, '');
    const successor = execution.runTask(id, async () => {
      const publisher = execution.records(id);
      publisher.set({
        id: 'live',
        kind: 'note',
        title: 'Successor',
        content: { text: 'New task' },
      });
      const before = execution.snapshot(id);
      records.remove('live');
      assert.throws(() => records.append('live', 'text', 'Stale'));
      assert.equal(execution.snapshot(id).sequence, before.sequence);
      assert.equal(execution.snapshot(id).records[0]?.title, 'Successor');
      publisher.remove('live');
      const removed = execution.snapshot(id);
      publisher.remove('live');
      assert.equal(execution.snapshot(id).sequence, removed.sequence);
      assert.deepEqual(removed.records, []);
    });
    await successor.result;
    assert.equal(execution.snapshot(id).summary.task, undefined);
    assert.deepEqual(execution.snapshot(id).records, []);
  },
);

test('a replacement strategy can recover once, yield to the user and release scheduled work on unload', async (t) => {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const app = await startTestProfile(paths, 'follow-ups', [
    ...base,
    {
      id: 'auto-continue',
      name: '@catyugu/mini-harness/auto-continue/host',
      config: { defaultMode: 'loop', maxRetries: 1, graceMs: 80 },
    },
  ]);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const { harnessConversation: runs, harnessSessions: sessions } = app.ctx;
  const { id } = await sessions.create();
  const sources: string[] = [];
  let reply = 'transient';
  await app.ctx.plugin({
    provide: ['harnessRunExecution'],
    apply(ctx) {
      ctx.provide('harnessRunExecution', {
        async execute(_, __, input) {
          await input.advance({
            prepare: async (item) => {
              sources.push(item.origin.source);
              return { content: [{ type: 'text', text: item.text }] };
            },
          });
          if (reply === 'repeat') {
            input.emit({ type: 'assistant-start' });
            input.emit({
              type: 'delta',
              text: 'I am still attempting the same operation without any progress or change in the outcome.\n'.repeat(
                7,
              ),
            });
            input.task.signal.throwIfAborted();
          }
          const error = reply === 'transient' || reply === 'permanent';
          input.assistant({
            role: 'assistant',
            timestamp: Date.now(),
            content: reply ? [{ type: 'text', text: reply }] : [],
            ...(error
              ? {
                  stopReason: 'error' as const,
                  errorKind: reply === 'transient' ? ('transient' as const) : ('permanent' as const),
                }
              : { stopReason: reply === 'length' ? ('length' as const) : ('stop' as const) }),
          });
          if (error) throw new Error('model failure');
        },
      });
    },
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  function send() {
    runs.send(id, { message: 'task', origin: { source: 'user' } });
    return expectPresent(runs.currentRun(id), 'user run').result;
  }
  function advance() {
    t.mock.timers.tick(80);
    return runs.currentRun(id)?.result;
  }
  await assert.rejects(send(), /model failure/);
  assert.ok(runs.info(id)?.assistantEntryId);
  reply = 'length';
  await advance();
  assert.deepEqual(sources, ['user', 'plugin']);
  assert.equal(advance(), undefined);
  reply = 'permanent';
  await assert.rejects(send(), /model failure/);
  assert.equal(advance(), undefined);
  reply = 'repeat';
  await assert.rejects(send(), /Repeated output/);
  reply = '~~~\n[DONE]\n~~~\n> [DONE]';
  await advance();
  reply = 'Done\n[DONE]';
  await advance();
  assert.equal(advance(), undefined);
  assert.deepEqual(sources.slice(-3), ['user', 'plugin', 'plugin']);
  reply = '';
  await send();
  reply = '[DONE]';
  await send();
  assert.equal(advance(), undefined);
  assert.deepEqual(sources.slice(-2), ['user', 'user']);
  reply = 'length';
  await send();
  const pending = expectPresent(advance(), 'admitted follow-up');
  reply = '[DONE]';
  runs.send(id, { message: 'take over', origin: { source: 'user' }, mode: 'queue' });
  await pending;
  assert.deepEqual(sources.slice(-2), ['user', 'user']);
  assert.deepEqual(runs.snapshot(id).inputs, []);
  reply = 'incomplete';
  await send();
  await expectPresent(app.ctx.harnessLoader.get('auto-continue')?.fiber, 'policy').dispose();
  assert.equal(advance(), undefined);
  await send();
  assert.equal(advance(), undefined);
});

test('startup recovers a delivered interruption once and leaves stopped inputs alone', async (t) => {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const start = () => bootProfile('restart', paths, { interactive: false, shutdown() {} });
  let app = await startTestProfile(paths, 'restart', [
    ...base,
    { id: 'auto-continue', name: '@catyugu/mini-harness/auto-continue/host', config: { graceMs: 100 } },
  ]);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const sessions = app.ctx.harnessSessions;
  const { id } = await sessions.create();
  const stopped = await sessions.create();
  for (const session of [id, stopped.id]) {
    const log = sessions.log(session);
    const runId = 'interrupted-' + session;
    log.append({
      type: 'plugin-record',
      namespace: 'runs/history',
      key: runId,
      category: 'execution',
      data: {
        id: runId,
        sessionId: session,
        createdAt: new Date().toISOString(),
        state: 'running',
        inputEntryId: null,
      },
    });
    log.append(
      historicalMessage({
        runId,
        origin: { source: 'user' },
        presentation: { userText: 'finish', attachments: [] },
        message: { role: 'user', timestamp: Date.now(), content: [{ type: 'text', text: 'finish' }] },
      }),
    );
    if (session === stopped.id) seedInboxPause(log);
  }
  await app.close();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  app = await start();
  const runs = app.ctx.harnessConversation;
  await app.ctx.plugin({
    provide: ['harnessRunExecution'],
    apply(ctx) {
      ctx.provide('harnessRunExecution', {
        async execute(_, __, input) {
          assert.ok(await input.advance());
          input.assistant({
            role: 'assistant',
            stopReason: 'stop',
            timestamp: Date.now(),
            content: [{ type: 'text', text: 'finished' }],
          });
        },
      });
    },
  });
  t.mock.timers.tick(100);
  await expectPresent(runs.currentRun(id), 'recovery').result;
  assert.deepEqual(
    runs.settlements(id).map((run) => run.state),
    ['interrupted', 'completed'],
  );
  assert.equal(runs.currentRun(stopped.id), undefined);
  assert.equal(runs.settlements(stopped.id).length, 1);
  await app.close();
  app = await start();
  t.mock.timers.tick(100);
  assert.equal(app.ctx.harnessConversation.currentRun(id), undefined);
  assert.equal(app.ctx.harnessConversation.settlements(id).length, 2);
});
