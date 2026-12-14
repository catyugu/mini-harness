import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
import type { RunExecutionInput } from '@mini-harness/conversation';
import { createFixturePaths } from '../support/mock-provider.ts';
import { startTestProfile } from '../support/profile.ts';
import { expectPresent } from '../support/required.ts';

test(
  'unloading a strategy cancels its task wait, then revokes its submissions after cleanup',
  { timeout: 15000 },
  async (t) => {
    const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
    const app = await startTestProfile(paths, 'execution-lifetime', [
      { id: 'profile-scopes', name: '@catyugu/mini-harness/scopes/profile-scopes' },
      { id: 'workspaces', name: '@catyugu/mini-harness/workspaces/host' },
      { id: 'session-fs', name: '@catyugu/mini-harness/session-fs' },
      { id: 'sessions', name: '@catyugu/mini-harness/sessions/host' },
      { id: 'tasks', name: '@catyugu/mini-harness/tasks/host' },
      { id: 'conversation-runtime', name: '@catyugu/mini-harness/conversation/runtime' },
    ]);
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
      apply(ctx) {
        ctx.provide('harnessRunExecution', {
          provider: ctx,
          async execute(scope, id, input) {
            await input.advance();
            const records = expectPresent(scope.get('harnessTaskRecords'), 'Run record publisher');
            capture({ input, records });
            try {
              await input.task.waitFor(child.id);
              assert.fail('Waiting succeeded after the strategy was unloaded');
            } finally {
              sessions
                .records(id, { pluginId: 'fixture', instanceId: 'fixture' })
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
      type: 'record',
      id: 'live',
      plugin: 'fixture',
      instanceId: 'fixture',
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
    assert.equal(execution.result(id, run.id)?.run.answerEntryId, leafId);
    const saved = execution.history(id)?.timeline.find(({ id }) => id === leafId);
    assert.ok(saved?.type === 'message' && saved.role === 'assistant');
    assert.deepEqual(saved.content, answer.content);
    assert.throws(() => input.assistant({ ...answer, content: [] }), /strategy has finished/);
    assert.throws(
      () =>
        input.toolExecution(
          {
            toolCallId: 'late',
            toolName: 'fixture',
            timestamp: 2,
            state: 'cancelled',
            content: [],
          },
          'accepted',
          undefined,
        ),
      /strategy has finished/,
    );
    assert.throws(() => input.emit({ type: 'delta', text: 'Late output' }), /strategy has finished/);
    assert.equal(sessions.log(id).leafId, leafId);
    assert.equal(execution.snapshot(id).summary.task, undefined);
    assert.deepEqual(execution.snapshot(id).records, []);
    assert.equal(execution.snapshot(id).partial, '');
    const successor = execution.runTask(app.ctx, id, async (scope) => {
      const publisher = expectPresent(scope.get('harnessTaskRecords'), 'Task record publisher');
      publisher.set({
        type: 'record',
        id: 'live',
        plugin: 'fixture',
        instanceId: 'fixture',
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
