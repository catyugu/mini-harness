import { conversationHistory, sendRun, activeRunCount, seedInboxPause } from '../support/runs.ts';
import { runTool } from '@mini-harness/tools/execution';
import { isViewMessage } from '@mini-harness/conversation-execution/message';
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMiniHarnessServer } from '../support/profile.ts';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import { createMockProvider, createFixturePaths } from '../support/mock-provider.ts';

test(
  'Native execution reads explicit paths and recursive task waits release the single child slot',
  { timeout: 30000 },
  async (t) => {
    const mock = await createMockProvider(({ messages }) => {
      const last = messages.at(-1);
      assert.ok(last);
      if (last.role === 'tool') {
        if (last.content.startsWith('{')) {
          const payload = JSON.parse(last.content);
          if (payload.sessionId && payload.state === 'accepted')
            return { tool: 'subagent_control', args: { action: 'wait', sessionId: payload.sessionId } };
          if (payload.sessionId) {
            assert.equal(payload.run.state, 'completed');
            assert.equal(typeof payload.answer, 'string');
          }
        }
        return (
          'Finished ' + ([...messages].reverse().find((message) => message.role === 'user')?.content ?? '')
        );
      }
      if (last.content === 'root task')
        return { tool: 'delegate', args: { task: 'child task', provider: 'local-mock' } };
      if (last.content.replace(/^\[agent[^\]]+\] /, '') === 'child task')
        return { tool: 'delegate', args: { task: 'leaf task' } };
      if (last.content === 'read policy') return { tool: 'read', args: { path: '../outside.txt' } };
      return 'Leaf finished';
    });
    const { root, paths } = createFixturePaths(mock.url);
    let app = await createMiniHarnessServer(paths);
    t.after(async () => {
      await app.close();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    writeFileSync(join(root, 'outside.txt'), 'private fixture');
    await app.runtime.configuration.update({
      entries: {
        background: { disabled: true },
        subagents: {
          config: { maxDepth: 2, maxParallel: 1, model: { provider: 'local-mock', id: 'mock-model' } },
        },
      },
    });
    const parent = app.runtime.plugins.ctx.harnessSessions.create();
    const toolResults: Extract<
      import('@mini-harness/conversation-execution/message').ViewMessage,
      { role: 'toolResult' }
    >[] = [];
    await sendRun(app.runtime.plugins.ctx, parent.id, 'root task', (event) => {
      if (event.type === 'branch')
        toolResults.push(
          ...event.entries.filter((entry) => entry.type === 'message' && entry.role === 'toolResult'),
        );
    });
    await waitUntil(
      () => app.runtime.plugins.ctx.harnessSessions.descendants([parent.id]).length,
      (length) => length === 3,
    );
    const records = app.runtime.plugins.ctx.harnessSessions
      .descendants([parent.id])
      .map((id) => app.runtime.plugins.ctx.harnessSessions.get(id));
    assert.deepEqual(
      records.map((record) => {
        assert.ok(record);
        return record.title;
      }),
      ['root task', 'child task', 'leaf task'],
    );
    const childRecord = records[1],
      leafRecord = records[2];
    assert.ok(childRecord && leafRecord);
    await app.runtime.plugins.ctx.harnessConversationExecution.currentRun(childRecord.id)?.result;
    await app.runtime.plugins.ctx.harnessConversationExecution.currentRun(leafRecord.id)?.result;
    const leafRun = expectPresent(
      app.runtime.plugins.ctx.harnessConversationExecution.info(leafRecord.id),
      'leaf run',
    );
    assert.deepEqual(conversationHistory(app.runtime.plugins.ctx, leafRecord.id).model, {
      provider: 'local-mock',
      id: 'mock-model',
    });
    assert.equal(
      app.runtime.plugins.ctx.harnessTools
        .list({
          resourceId: leafRecord.id,
          scope: app.runtime.plugins.ctx.harnessSessions.runScope(leafRecord.id),
        })
        .map(({ name }) => name)
        .includes('delegate'),
      false,
    );
    assert.ok(
      toolResults.some(
        (event) => event.toolState === 'finished' && event.details?.sessionId === childRecord.id,
      ),
    );
    const check = app.runtime.plugins.ctx.harnessSessions.create();
    await sendRun(app.runtime.plugins.ctx, check.id, 'read policy');
    const result = conversationHistory(app.runtime.plugins.ctx, check.id)
      .timeline.filter(isViewMessage)
      .find((message) => message.role === 'toolResult');
    assert.ok(result);
    assert.equal(result.toolState, 'finished');
    assert.match(JSON.stringify(result.content), /private fixture/);
    await waitUntil(
      () => activeRunCount(app.runtime.plugins.ctx),
      (count) => count === 0,
    );
    await app.close();
    app = await createMiniHarnessServer(paths);
    await waitUntil(
      () => activeRunCount(app.runtime.plugins.ctx),
      (count) => count === 0,
    );
    const ctx = app.runtime.plugins.ctx;
    seedInboxPause(ctx.harnessSessions.log(childRecord.id));
    await sendRun(ctx, leafRecord.id, 'Follow-up');
    const control = expectPresent(
      ctx.harnessTools.list({ resourceId: childRecord.id }).find(({ name }) => name === 'subagent_control'),
      'child status tool',
    );
    const status = await runTool(control, 'historical-status', {
      action: 'status',
      sessionId: leafRecord.id,
      runId: leafRun.id,
    });
    const [part] = status.content;
    assert.ok(part?.type === 'text');
    assert.equal(JSON.parse(part.text).answer, 'Leaf finished');
    assert.equal(JSON.parse(part.text).run.id, leafRun.id);
    const exported = app.runtime.plugins.ctx.harnessSessions.export([parent.id, childRecord.id]);
    assert.deepEqual(
      exported.map(({ id, parentId }) => ({ id, parentId })),
      records.map((record) => {
        assert.ok(record);
        return { id: record.id, parentId: record.parentId };
      }),
    );
    assert.ok(exported.every(({ log }) => log?.includes('"type":"session"')));
    assert.equal(conversationHistory(app.runtime.plugins.ctx, leafRecord.id).model?.id, 'mock-model');
  },
);

test('stopping a root leaves its delegated child running', { timeout: 15000 }, async (t) => {
  const parentEntered = gate();
  const childEntered = gate();
  const held = gate();
  t.after(() => held.release());
  const { app } = await fixture(t, async ({ messages }) => {
    const last = messages.at(-1);
    if (last?.content === 'start child') return { tool: 'delegate', args: { task: 'hold child' } };
    if (last?.content.endsWith('] hold child')) childEntered.release();
    else parentEntered.release();
    await held.promise;
    return 'Released';
  });
  const ctx = app.runtime.plugins.ctx;
  const parent = ctx.harnessSessions.create();
  const pending = sendRun(ctx, parent.id, 'start child');
  const aborted = assert.rejects(pending, /Stopped by the user/);
  await Promise.all([parentEntered.promise, childEntered.promise]);
  const child = ctx.harnessSessions.list().find(({ parentId }) => parentId === parent.id);
  assert.ok(child);
  const { harnessConversationExecution: execution } = ctx;
  const active = expectPresent(execution.currentRun(parent.id), 'parent run');
  assert.equal(execution.stop(parent.id, active.id), true);
  await aborted;
  assert.equal(ctx.harnessConversationExecution.info(child.id)?.state, 'running');
  held.release();
  await ctx.harnessConversationExecution.currentRun(child.id)?.result;
  assert.equal(ctx.harnessConversationExecution.info(child.id)?.state, 'completed');
  assert.equal(activeRunCount(ctx), 0);
  assert.equal(ctx.harnessSessions.export([parent.id]).length, 2);
});

function gate() {
  let release: () => void;
  const promise = new Promise<void>((done) => {
    release = done;
  });
  return { promise, release: () => release() };
}

test(
  'child queues honor live limits, explicit cancellation, and depth restrictions',
  { timeout: 15000 },
  async (t) => {
    const held = [gate(), gate(), gate()];
    const entered = [gate(), gate(), gate()];
    let requests = 0;
    t.after(() => {
      for (const gate of held) gate.release();
    });
    const { app } = await fixture(t, async () => {
      const index = requests++;
      const ready = entered[index],
        gate = held[index];
      assert.ok(ready && gate, 'Mock received more requests than expected');
      ready.release();
      await gate.promise;
      return 'Done';
    });
    await app.runtime.configuration.update({ entries: { subagents: { config: { maxParallel: 1 } } } });
    const parent = app.runtime.plugins.ctx.harnessSessions.create();
    seedInboxPause(app.runtime.plugins.ctx.harnessSessions.log(parent.id));
    const tools = app.runtime.plugins.ctx.harnessTools;
    const delegate = expectPresent(
      tools
        .list({ resourceId: parent.id, scope: app.runtime.plugins.ctx.harnessSessions.runScope(parent.id) })
        .find(({ name }) => name === 'delegate'),
      'delegate tool',
    );
    const start = (task: string) =>
      runTool(delegate, task, {
        task,
        provider: 'local-mock',
        model: 'mock-model',
      });
    const first = await start('First child');
    assert.ok(entered[0] && entered[1]);
    await entered[0].promise;
    const second = await start('Second child');
    const third = await start('Cancelled queued child');
    assert.equal(third.details?.state, 'accepted');
    const queued = await waitUntil(
      () =>
        app.runtime.plugins.ctx.harnessSessions
          .list()
          .find(({ title }) => title === 'Cancelled queued child'),
      Boolean,
    );
    assert.ok(queued);
    const execution = app.runtime.plugins.ctx.harnessConversationExecution;
    const active = expectPresent(execution.currentRun(queued.id), 'queued child run');
    assert.equal(active.snapshot().state, 'queued');
    execution.stop(queued.id, active.id);
    await assert.rejects(active.result, /Stopped by the user/);
    assert.equal(app.runtime.plugins.ctx.harnessConversationExecution.info(queued.id)?.state, 'cancelled');
    assert.equal(requests, 1);
    await app.runtime.configuration.update({ entries: { subagents: { config: { maxParallel: 2 } } } });
    await entered[1].promise;
    await app.runtime.configuration.update({ entries: { subagents: { config: { maxParallel: 1 } } } });
    assert.equal(
      activeRunCount(app.runtime.plugins.ctx),
      2,
      'Lowering the limit preserves existing executions',
    );
    const child = app.runtime.plugins.ctx.harnessSessions.list().find(({ title }) => title === 'First child');
    assert.ok(child);
    assert.equal(
      tools
        .list({ resourceId: child.id, scope: app.runtime.plugins.ctx.harnessSessions.runScope(child.id) })
        .some(({ name }) => name === 'delegate'),
      false,
    );
    assert.ok(held[0] && held[1]);
    held[0].release();
    held[1].release();
    await Promise.all(
      [first, second].map(
        (result) =>
          app.runtime.plugins.ctx.harnessConversationExecution.currentRun(String(result.details?.sessionId))
            ?.result,
      ),
    );
    assert.equal(activeRunCount(app.runtime.plugins.ctx), 0);
    assert.equal(requests, 2, 'Cancelled queued children never reach the provider');
  },
);

test(
  'agent messages steer an active child and wake an idle parent without ending the sender',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    t.after(held.release);
    const { app } = await fixture(t, async ({ messages }) => {
      if (messages.at(-1)?.content.endsWith('] Original child input')) {
        entered.release();
        await held.promise;
      }
      return 'Acknowledged';
    });
    const {
      harnessConversationExecution: execution,
      harnessSessions: sessions,
      harnessTools: tools,
    } = app.runtime.plugins.ctx;
    const parent = sessions.create();
    const tool = (id: string, name: string) =>
      expectPresent(
        tools.list({ resourceId: id, scope: sessions.runScope(id) }).find((tool) => tool.name === name),
        name,
      );
    const child = await runTool(tool(parent.id, 'delegate'), 'delegate', {
      task: 'Original child input',
      provider: 'local-mock',
      model: 'mock-model',
    });
    const childId = String(child.details?.sessionId);
    const childRun = expectPresent(execution.currentRun(childId), 'child task');
    await entered.promise;
    await runTool(tool(parent.id, 'send_message'), 'steer-child', {
      sessionId: childId,
      message: 'Additional instruction',
    });
    await runTool(
      tool(childId, 'send_message'),
      'report-to-parent',
      {
        sessionId: parent.id,
        message: 'Work started',
      },
      { executionId: childRun.id },
    );
    assert.equal(execution.currentRun(childId)?.id, childRun.id);
    assert.equal(childRun.signal.aborted, false);
    await expectPresent(execution.currentRun(parent.id), 'awakened parent').result;
    assert.equal(execution.currentRun(childId)?.id, childRun.id);
    held.release();
    await childRun.result;
    await waitUntil(() => execution.hasInbox(parent.id, childRun.id + ':settled'), Boolean);
    await execution.currentRun(parent.id)?.result;
    const childInputs = execution
      .history(childId)!
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user');
    assert.equal(childInputs.length, 2);
    assert.ok(childInputs.every(({ origin }) => origin.senderSessionId === parent.id));
    assert.equal(execution.info(childId)?.inputEntryId, childInputs[1].id);
    const parentInputs = conversationHistory(app.runtime.plugins.ctx, parent.id)
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user');
    assert.equal(parentInputs.length, 2);
    assert.ok(
      parentInputs.every(
        ({ origin }) => origin?.senderSessionId === childId && origin.taskId === childRun.id,
      ),
    );
    assert.deepEqual(parentInputs[0].content, [{ type: 'text', text: 'Work started' }]);
    assert.match(JSON.stringify(parentInputs[1].content), /Child run completed/);
  },
);
