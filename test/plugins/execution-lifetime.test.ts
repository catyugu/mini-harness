import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
import type { RunExecutionInput } from '@mini-harness/conversation-execution/execution-api';
import { createFixturePaths } from '../support/mock-provider.ts';
import { startTestProfile } from '../support/profile.ts';
import { expectPresent } from '../support/required.ts';

test(
  'unloading a strategy cancels its task wait, then revokes its submissions after cleanup',
  { timeout: 15000 },
  async (t) => {
    const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
    const app = await startTestProfile(paths, 'execution-lifetime', [
      { id: 'profile-scopes', module: 'mini-harness/plugins/profile-scopes' },
      { id: 'workspaces', module: 'mini-harness/plugins/workspaces' },
      { id: 'session-fs', module: 'mini-harness/plugins/session-fs' },
      { id: 'sessions', module: 'mini-harness/plugins/sessions' },
      { id: 'tasks', module: 'mini-harness/plugins/tasks' },
      { id: 'conversation-execution', module: 'mini-harness/plugins/conversation-execution' },
    ]);
    const {
      harnessSessions: sessions,
      harnessTasks: tasks,
      harnessConversationExecution: execution,
    } = app.ctx;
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
      provider: undefined,
      model: undefined,
      usage: undefined,
      errorMessage: undefined,
      errorKind: undefined,
      providerData: undefined,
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
            await input.deliver();
            const records = expectPresent(scope.get('harnessRunRecords'), 'Run record publisher');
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
    execution.send(id, { message: 'Wait for work' });
    const run = expectPresent(execution.currentRun(id), 'current run');
    const { input, records } = await entered;
    assert.equal(run.snapshot().state, 'waiting');
    const content = { text: 'Published' };
    const cursor = expectPresent(execution.info(id), 'current status').sequence;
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
    execution.watch(id, run.id, cursor, (event) => {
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
        input.toolResult({
          role: 'toolResult',
          details: {},
          detailKeys: [],
          elapsedMs: undefined,
          toolCallId: 'late',
          toolName: 'fixture',
          timestamp: 2,
          state: 'cancelled',
          content: [],
        }),
      /strategy has finished/,
    );
    assert.throws(() => input.emit({ type: 'delta', text: 'Late output' }), /strategy has finished/);
    assert.equal(sessions.log(id).leafId, leafId);
  },
);
