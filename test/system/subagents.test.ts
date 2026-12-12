import { sessionEvent } from '@mini-harness/conversation/api';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { isViewMessage } from '@mini-harness/conversation/message';
import { messageRecord } from '@mini-harness/conversation/transcript';
import { modelMessages } from '@mini-harness/conversation/model-context';
import type { ToolDisplay } from '@mini-harness/conversation/tool-record';
import { runTool } from '@mini-harness/tools/execution';
import type { Context } from '@catyugu/mini-harness/cordis';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import { activeRunCount, seedInboxPause, sendRun, toolRecords } from '../support/runs.ts';

function gate() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, release: () => resolve() };
}

function sessionTools(ctx: Context, resourceId: string) {
  return ctx.harnessTools.list({ resourceId, scope: ctx.harnessSessions.runScope(resourceId) });
}

function agentTool(ctx: Context, resourceId: string, name: string) {
  return expectPresent(
    sessionTools(ctx, resourceId).find((tool) => tool.name === name),
    name,
  );
}

function finishedJson(result: Pick<ToolDisplay, 'state' | 'content'>): unknown {
  assert.equal(result.state, 'finished');
  const part = result.content?.[0];
  assert.ok(part?.type === 'text');
  return JSON.parse(part.text);
}

function receipt(result: Pick<ToolDisplay, 'state' | 'content' | 'details'>) {
  const { sessionId, runId } = result.details ?? {};
  assert.ok(typeof sessionId === 'string' && typeof runId === 'string');
  assert.deepEqual(finishedJson(result), { sessionId, runId });
  return { sessionId, runId };
}

async function spawn(ctx: Context, ownerId: string, task: string) {
  const result = await runTool(agentTool(ctx, ownerId, 'spawn'), task, { task, provider: 'local-mock' });
  return receipt({
    ...result,
    ...(result.displayDetails === undefined ? {} : { details: result.displayDetails }),
  });
}

function notices(ctx: Context, id: string) {
  return ctx.harnessSessions.inspectLog(id, (log) =>
    log.branch().flatMap((entry) => {
      const event = sessionEvent(entry);
      return event?.namespace === 'subagents' ? [event] : [];
    }),
  );
}

function inputs(ctx: Context, id: string) {
  return ctx.harnessConversation
    .history(id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
}

test(
  'fork inherits only the history before an active tool batch and spawn starts empty',
  { timeout: 15000 },
  async (t) => {
    const forkEntered = gate();
    // Child completion notices must arrive after the parent tool-batch assertion.
    const releaseChildren = gate();
    t.after(releaseChildren.release);
    let inheritedContext: { role: string; content: string }[] = [];
    let emptyContext: typeof inheritedContext = [];
    let siblingPath = '';
    const { app } = await fixture(
      t,
      async ({ messages }) => {
        const last = messages.at(-1);
        const input = messages.filter(({ role }) => role === 'user').at(-1)?.content;
        if (last?.content === 'Remember this context') return 'Earlier answer';
        if (last?.content === 'Open both kinds of child') {
          return {
            text: 'Active batch assistant text',
            tools: [
              { tool: 'read', args: { path: siblingPath } },
              { tool: 'fork', args: { task: 'Continue with inherited context' } },
              { tool: 'spawn', args: { task: 'Start with no context' } },
            ],
          };
        }
        if (input?.endsWith('] Continue with inherited context')) {
          inheritedContext = messages;
          forkEntered.release();
          await releaseChildren.promise;
          return 'Forked answer';
        }
        if (input?.endsWith('] Start with no context')) {
          emptyContext = messages;
          await releaseChildren.promise;
          return 'Spawned answer';
        }
        return last?.role === 'tool' ? 'Batch finished' : 'Notice acknowledged';
      },
      (paths) => {
        siblingPath = join(paths.cwd, '..', 'outside.txt');
        writeFileSync(siblingPath, 'Sibling read result');
      },
    );
    const ctx = app.runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const root = await sessions.create();
    await sendRun(ctx, root.id, 'Remember this context');
    const published = new Map<string, string[]>();
    const observe = (id: string) => {
      if (sessions.get(id)?.ownerId === root.id)
        published.set(
          id,
          execution.snapshot(id).queue.map(({ text }) => text),
        );
    };
    t.after(ctx.on('session/membership-changed', observe));
    const opening = sendRun(ctx, root.id, 'Open both kinds of child');
    await forkEntered.promise;
    assert.equal(await opening, 'Batch finished');

    const results = toolRecords(execution.history(root.id).timeline).map(({ content }) => content);
    const read = expectPresent(
      results.find(({ name }) => name === 'read'),
      'sibling read',
    );
    assert.equal(read.state, 'finished');
    assert.match(JSON.stringify(read.content), /Sibling read result/);
    const fork = receipt(
      expectPresent(
        results.find(({ name }) => name === 'fork'),
        'fork receipt',
      ),
    );
    const spawned = receipt(
      expectPresent(
        results.find(({ name }) => name === 'spawn'),
        'spawn receipt',
      ),
    );
    const boundary = expectPresent(
      inputs(ctx, root.id).find(({ text }) => text === 'Open both kinds of child'),
      'fork boundary',
    );
    assert.deepEqual(sessions.get(fork.sessionId)?.origin, { sessionId: root.id, entryId: boundary.id });
    assert.equal(sessions.get(spawned.sessionId)?.origin, null);
    assert.deepEqual(published.get(fork.sessionId), ['Continue with inherited context']);
    assert.deepEqual(published.get(spawned.sessionId), ['Start with no context']);
    for (const { sessionId } of [fork, spawned]) {
      assert.equal(sessions.get(sessionId)?.ownerId, root.id);
      assert.equal(sessions.get(sessionId)?.workspaceId, root.workspaceId);
      assert.deepEqual(toolRecords(execution.history(sessionId).timeline), []);
    }
    assert.equal(execution.currentRun(fork.sessionId)?.id, fork.runId);
    releaseChildren.release();
    await waitUntil(
      () => activeRunCount(ctx),
      (count) => count === 0,
    );
    assert.equal(execution.result(fork.sessionId, fork.runId)?.answer, 'Forked answer');
    assert.equal(execution.result(spawned.sessionId, spawned.runId)?.answer, 'Spawned answer');
    assert.deepEqual(
      inheritedContext
        .filter(({ role }) => role !== 'system')
        .map(({ role, content }) => [role, content?.replace(/^\[agent[^\]]+\] /, '')]),
      [
        ['user', 'Remember this context'],
        ['assistant', 'Earlier answer'],
        ['user', 'Open both kinds of child'],
        ['user', 'Continue with inherited context'],
      ],
    );
    assert.deepEqual(
      emptyContext
        .filter(({ role }) => role !== 'system')
        .map(({ role, content }) => [role, content?.replace(/^\[agent[^\]]+\] /, '')]),
      [['user', 'Start with no context']],
    );

    const sourceEntryId = execution.history(fork.sessionId).leafId;
    const independent = await sessions.fork({ sessionId: fork.sessionId, entryId: sourceEntryId });
    assert.deepEqual(independent.origin, { sessionId: fork.sessionId, entryId: sourceEntryId });
    assert.deepEqual(
      finishedJson(await runTool(agentTool(ctx, independent.id, 'list_agents'), 'list', {})),
      [],
    );
    await assert.rejects(
      runTool(agentTool(ctx, independent.id, 'send_message'), 'cross-tree-message', {
        sessionId: fork.sessionId,
        message: 'This should not arrive',
      }),
      /Agent not found in this ownership tree/,
    );
    const deleted = await sessions.delete([root.id]);
    assert.deepEqual(new Set(deleted), new Set([root.id, fork.sessionId, spawned.sessionId]));
    assert.ok(sessions.get(independent.id));
    assert.ok(
      execution
        .history(independent.id)
        .timeline.some(
          (entry) =>
            isViewMessage(entry) &&
            entry.role === 'assistant' &&
            entry.content.some((part) => part.type === 'text' && part.text === 'Forked answer'),
        ),
    );
  },
);

test('invalid input and failed initialization never publish a child', async (t) => {
  const { app, mock, paths } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessSessionPersistence: storage } = ctx;
  const parent = await sessions.create();
  const published: string[] = [];
  const observe = (id: string) => {
    published.push(id);
  };
  t.after(ctx.on('session/membership-changed', observe));
  await assert.rejects(spawn(ctx, parent.id, '   '), /Invalid message/);

  let failedId: string | undefined;
  const open = storage.openWriter.bind(storage);
  const fault = t.mock.method(storage, 'openWriter', (...[session, validate]: Parameters<typeof open>) => {
    const writer = open(session, validate);
    if (session.ownerId !== parent.id) return writer;
    failedId = session.id;
    return {
      close: () => writer.close(),
      append(entry: Parameters<typeof writer.append>[0]) {
        if (entry.type === 'plugin-record' && entry.namespace === 'runs/inbox')
          throw new Error('Could not persist the initial input');
        writer.append(entry);
      },
    };
  });
  try {
    await assert.rejects(spawn(ctx, parent.id, 'Write fails'), /Could not persist the conversation snapshot/);
  } finally {
    fault.mock.restore();
  }
  const unpublishedId = expectPresent(failedId, 'unpublished session ID');
  assert.deepEqual(published, []);
  assert.deepEqual(sessions.descendants([parent.id]), [parent.id]);
  assert.equal(storage.loadCatalog().pendingCleanup, undefined);
  const folder = join(paths.home, 'sessions');
  if (existsSync(folder))
    assert.ok(!readdirSync(folder, { recursive: true }).some((file) => String(file).includes(unpublishedId)));
  assert.equal(mock.requests.length, 0);
});

test('reopening a log after a failed settlement does not replay accepted input', async (t) => {
  const entered = gate();
  const release = gate();
  t.after(release.release);
  const { app, mock } = await fixture(t, async () => {
    entered.release();
    await release.promise;
    return 'Done';
  });
  const ctx = app.runtime.ctx;
  const {
    harnessSessions: sessions,
    harnessConversation: execution,
    harnessSessionPersistence: storage,
  } = ctx;
  const parent = await sessions.create();
  seedInboxPause(sessions.log(parent.id));
  const open = storage.openWriter.bind(storage);
  const fault = t.mock.method(storage, 'openWriter', (...[session, validate]: Parameters<typeof open>) => {
    const writer = open(session, validate);
    if (session.ownerId !== parent.id) return writer;
    return {
      close: () => writer.close(),
      append(entry: Parameters<typeof writer.append>[0]) {
        if (
          entry.type === 'plugin-record' &&
          entry.namespace === 'runs/history' &&
          typeof entry.data === 'object' &&
          entry.data !== null &&
          'state' in entry.data &&
          (entry.data.state === 'completed' ||
            entry.data.state === 'failed' ||
            entry.data.state === 'cancelled' ||
            entry.data.state === 'interrupted')
        )
          throw new Error('Could not save settlement');
        writer.append(entry);
      },
    };
  });
  try {
    const child = await spawn(ctx, parent.id, 'Run exactly once');
    await entered.promise;
    const active = expectPresent(execution.currentRun(child.sessionId), 'live child Run');
    release.release();
    await assert.rejects(active.result, /Run settlement could not be saved/);
    fault.mock.restore();
    assert.match(sessions.logError(child.sessionId)!, /Could not save settlement/);
    execution.send(child.sessionId, { message: 'Only this input runs now', origin: { source: 'user' } });
    const next = expectPresent(execution.currentRun(child.sessionId), 'reopened child Run');
    await next.result;
    assert.equal(execution.result(child.sessionId, next.id)?.answer, 'Done');
    assert.equal(sessions.logError(child.sessionId), undefined);
    assert.equal(execution.result(child.sessionId, child.runId)?.run.state, 'interrupted');
    assert.deepEqual(
      inputs(ctx, child.sessionId).map(({ text }) => text),
      ['Run exactly once', 'Only this input runs now'],
    );
    assert.equal(mock.requests.length, 2);
    assert.deepEqual(
      notices(ctx, parent.id).map(({ key }) => key),
      [child.runId + ':settled'],
    );
  } finally {
    fault.mock.restore();
  }
});

test('startup delivers an initial Inbox input after uncertain session publication', async (t) => {
  const { app, mock } = await fixture(t);
  const { runtime } = app;
  const ctx = runtime.ctx;
  const { harnessSessions: sessions, harnessSessionPersistence: storage } = ctx;
  const parent = await sessions.create();
  seedInboxPause(sessions.log(parent.id));
  const commit = storage.commitCatalog.bind(storage);
  const loseAcknowledgement = t.mock.method(
    storage,
    'commitCatalog',
    (catalog: Parameters<typeof commit>[0]) => {
      commit(catalog);
      if (catalog.sessions.some(({ ownerId }) => ownerId === parent.id))
        throw new Error('Lost publication acknowledgement');
    },
  );
  try {
    await assert.rejects(spawn(ctx, parent.id, 'Deliver committed input'), /Restart the Profile/);
  } finally {
    loseAcknowledgement.mock.restore();
  }
  assert.deepEqual(sessions.descendants([parent.id]), [parent.id]);
  const child = expectPresent(
    storage.loadCatalog().sessions.find(({ ownerId }) => ownerId === parent.id),
    'published child',
  );
  for (let restart = 0; restart < 2; restart++) {
    await runtime.stop();
    await runtime.start();
    const execution = runtime.ctx.harnessConversation;
    await waitUntil(
      () => execution.settlements(child.id),
      (runs) => runs.length === 1,
    );
    const [run] = execution.settlements(child.id);
    assert.ok(run);
    assert.equal(run.state, 'completed');
    assert.deepEqual(execution.snapshot(child.id).queue, []);
    assert.equal(inputs(runtime.ctx, child.id).length, 1);
    const events = await waitUntil(
      () => notices(runtime.ctx, parent.id),
      (items) => items.length === 1,
    );
    assert.equal(events[0]?.key, run.id + ':settled');
    assert.deepEqual(execution.snapshot(parent.id).queue, []);
  }
  assert.equal(mock.requests.length, 1);
});

test('tool call lookup ignores other branches even for the active Run', async (t) => {
  const entered = gate();
  const release = gate();
  t.after(release.release);
  const { app } = await fixture(t, async () => {
    entered.release();
    await release.promise;
    return 'Done';
  });
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const { id } = await sessions.create();
  const result = sendRun(ctx, id, 'Active branch');
  await entered.promise;
  const run = expectPresent(execution.currentRun(id), 'active Run');
  const log = sessions.log(id);
  const leaf = log.leafId;
  const outside = log.appendAt(
    messageRecord({
      runId: run.id,
      message: {
        role: 'assistant',
        timestamp: Date.now(),
        stopReason: 'toolUse',
        content: [{ type: 'toolCall', id: 'other-branch', name: 'fork', arguments: {} }],
      },
    }),
    null,
    leaf,
  );
  log.select(leaf, outside.id);
  assert.throws(
    () => execution.toolCallParent(id, run.id, 'other-branch'),
    /not found in active conversation history/,
  );
  release.release();
  assert.equal(await result, 'Done');
});

test('recursive waits yield the single child slot and reject a wait cycle', { timeout: 15000 }, async (t) => {
  const { app } = await fixture(t, ({ messages }) => {
    const last = messages.at(-1);
    const input = messages.filter(({ role }) => role === 'user').at(-1)?.content;
    if (last?.role === 'tool' && (input === 'Root task' || input?.endsWith('] Child task'))) {
      const result = JSON.parse(last.content);
      if ('runId' in result) return { tool: 'subagent_control', args: { action: 'wait', ...result } };
      return input === 'Root task' ? 'Root finished' : 'Child finished';
    }
    if (last?.content === 'Root task')
      return { tool: 'spawn', args: { task: 'Child task', provider: 'local-mock' } };
    if (last?.content.endsWith('] Child task')) return { tool: 'spawn', args: { task: 'Leaf task' } };
    if (last?.content.endsWith('] Leaf task')) {
      const child = expectPresent(
        app.runtime.ctx.harnessSessions.list().find(({ title }) => title === 'Child task'),
        'child session',
      );
      assert.equal(app.runtime.ctx.harnessConversation.currentRun(child.id)?.snapshot().state, 'waiting');
      return { tool: 'subagent_control', args: { action: 'wait', sessionId: child.id } };
    }
    return last?.role === 'tool' ? 'Leaf finished' : 'Notice acknowledged';
  });
  await app.runtime.configuration.update([
    {
      id: 'subagents',
      config: { maxDepth: 2, maxParallel: 1, model: { provider: 'local-mock', id: 'mock-model' } },
    },
  ]);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const root = await sessions.create();
  assert.equal(await sendRun(ctx, root.id, 'Root task'), 'Root finished');
  await waitUntil(
    () => activeRunCount(ctx),
    (count) => count === 0,
  );

  const resultFor = (sessionId: string, tool: string) =>
    expectPresent(
      toolRecords(execution.history(sessionId).timeline).find(({ content }) => content.name === tool),
      tool,
    ).content;
  const child = receipt(resultFor(root.id, 'spawn'));
  const leaf = receipt(resultFor(child.sessionId, 'spawn'));
  assert.deepEqual(sessions.descendants([root.id]), [root.id, child.sessionId, leaf.sessionId]);
  assert.deepEqual(execution.history(leaf.sessionId).selection?.model, {
    provider: 'local-mock',
    id: 'mock-model',
  });
  assert.ok(sessionTools(ctx, leaf.sessionId).every(({ name }) => name !== 'spawn' && name !== 'fork'));
  const circular = resultFor(leaf.sessionId, 'subagent_control');
  assert.equal(circular.state, 'error');
  assert.match(JSON.stringify(circular.content), /Circular task wait/);
  for (const [waiterId, target, answer] of [
    [root.id, child, 'Child finished'],
    [child.sessionId, leaf, 'Leaf finished'],
  ] as const) {
    const result = finishedJson(resultFor(waiterId, 'subagent_control'));
    assert.ok(result && typeof result === 'object');
    assert.partialDeepStrictEqual(result, {
      sessionId: target.sessionId,
      run: { id: target.runId, state: 'completed' },
      answer,
    });
  }
});

test(
  'stopping the parent before the tool returns leaves the admitted child running',
  { timeout: 15000 },
  async (t) => {
    const childEntered = gate();
    const held = gate();
    t.after(held.release);
    const { app } = await fixture(t, async ({ messages }) => {
      const last = messages.at(-1);
      if (last?.content === 'start child') return { tool: 'spawn', args: { task: 'hold child' } };
      assert.match(last?.content ?? '', /\] hold child$/);
      childEntered.release();
      await held.promise;
      return 'Released';
    });
    const ctx = app.runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const parent = await sessions.create();
    let stopped = false;
    const stopParent = (id: string) => {
      if (sessions.get(id)?.ownerId !== parent.id) return;
      const run = execution.currentRun(parent.id);
      if (run) stopped = execution.stop(parent.id, run.id);
    };
    t.after(ctx.on('session/membership-changed', stopParent));
    await assert.rejects(sendRun(ctx, parent.id, 'start child'), /Stopped by the user/);
    assert.equal(stopped, true);
    await childEntered.promise;
    const child = expectPresent(
      sessions.list().find(({ ownerId }) => ownerId === parent.id),
      'child',
    );
    const childRun = expectPresent(execution.currentRun(child.id), 'child run');
    assert.equal(childRun.snapshot().state, 'running');
    held.release();
    await childRun.result;
    assert.equal(execution.result(child.id, childRun.id)?.run.state, 'completed');
    assert.equal(activeRunCount(ctx), 0);
  },
);

test('child queues honor live limits and run-specific cancellation', { timeout: 15000 }, async (t) => {
  const firstEntered = gate();
  const secondEntered = gate();
  const held = gate();
  t.after(held.release);
  const { app } = await fixture(t, async ({ messages }) => {
    const input = messages.at(-1)?.content;
    if (input?.endsWith('] First child')) firstEntered.release();
    else if (input?.endsWith('] Second child')) secondEntered.release();
    else assert.fail('Unexpected provider input: ' + input);
    await held.promise;
    return 'Done';
  });
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  await app.runtime.configuration.update([{ id: 'subagents', config: { maxParallel: 1 } }]);
  const parent = await sessions.create();
  seedInboxPause(sessions.log(parent.id));
  const first = await spawn(ctx, parent.id, 'First child');
  await firstEntered.promise;
  const second = await spawn(ctx, parent.id, 'Second child');
  const cancelled = await spawn(ctx, parent.id, 'Cancelled queued child');
  const queuedRun = expectPresent(execution.currentRun(cancelled.sessionId), 'queued run');
  const firstRun = expectPresent(execution.currentRun(first.sessionId), 'first run');
  const secondRun = expectPresent(execution.currentRun(second.sessionId), 'second run');
  assert.equal(queuedRun.id, cancelled.runId);
  assert.equal(queuedRun.snapshot().state, 'queued');
  assert.equal(secondRun.snapshot().state, 'queued');
  const control = agentTool(ctx, parent.id, 'subagent_control');
  const stopping = assert.rejects(queuedRun.result, /Stopped by the user/);
  const stopped = finishedJson(await runTool(control, 'stop-queued', { action: 'stop', ...cancelled }));
  assert.ok(stopped && typeof stopped === 'object');
  assert.partialDeepStrictEqual(stopped, cancelled);
  await stopping;
  assert.equal(execution.result(cancelled.sessionId, cancelled.runId)?.run.state, 'cancelled');
  await runTool(agentTool(ctx, parent.id, 'send_message'), 'message-to-paused-child', {
    sessionId: cancelled.sessionId,
    message: 'Stay queued',
    mode: 'interrupt',
  });
  assert.equal(execution.currentRun(cancelled.sessionId), undefined);
  assert.ok(execution.snapshot(cancelled.sessionId).queue.some(({ text }) => text === 'Stay queued'));

  await app.runtime.configuration.update([{ id: 'subagents', config: { maxParallel: 2 } }]);
  await secondEntered.promise;
  await app.runtime.configuration.update([{ id: 'subagents', config: { maxParallel: 1 } }]);
  assert.equal(firstRun.snapshot().state, 'running');
  assert.equal(secondRun.snapshot().state, 'running');
  held.release();
  await Promise.all([firstRun.result, secondRun.result]);
  assert.equal(activeRunCount(ctx), 0);
});

test(
  'tree peers can list, steer and inspect runs, while stop requires a direct child',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    const followUpEntered = gate();
    const followUpHeld = gate();
    t.after(() => {
      held.release();
      followUpHeld.release();
    });
    const { app } = await fixture(t, async ({ messages }) => {
      const last = messages.at(-1)?.content;
      if (last?.endsWith('] Original child input')) {
        entered.release();
        await held.promise;
      }
      if (last?.endsWith('] Follow-up input')) {
        followUpEntered.release();
        await followUpHeld.promise;
        return 'Follow-up answer';
      }
      return last?.endsWith('] Additional instruction') ? 'Steered answer' : 'Acknowledged';
    });
    const ctx = app.runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const parent = await sessions.create();
    seedInboxPause(sessions.log(parent.id));
    const receiver = await spawn(ctx, parent.id, 'Original child input');
    const sender = await spawn(ctx, parent.id, 'Sender input');
    const niece = await sessions.create({ ownerId: sender.sessionId, title: 'Niece' });
    const receiverRun = expectPresent(execution.currentRun(receiver.sessionId), 'receiver run');
    await entered.promise;

    const peers = finishedJson(await runTool(agentTool(ctx, receiver.sessionId, 'list_agents'), 'peers', {}));
    assert.ok(Array.isArray(peers));
    assert.deepEqual(
      new Set(peers.map(({ sessionId }) => sessionId)),
      new Set([parent.id, sender.sessionId, niece.id]),
    );
    const senderControl = agentTool(ctx, sender.sessionId, 'subagent_control');
    const status = (target: { sessionId: string; runId?: string }) =>
      runTool(senderControl, 'peer-status', { action: 'status', ...target });
    const live = finishedJson(await status({ sessionId: receiver.sessionId }));
    assert.ok(live && typeof live === 'object');
    assert.partialDeepStrictEqual(live, {
      sessionId: receiver.sessionId,
      run: { id: receiver.runId, state: 'running' },
    });
    await assert.rejects(
      runTool(senderControl, 'stop-sibling', { action: 'stop', ...receiver }),
      /Only a direct child/,
    );
    await assert.rejects(
      runTool(senderControl, 'wait-without-task-context', { action: 'wait', ...receiver }),
      /does not support cooperative waiting/,
    );
    await runTool(
      agentTool(ctx, sender.sessionId, 'send_message'),
      'steer-sibling',
      {
        sessionId: receiver.sessionId,
        message: 'Additional instruction',
      },
      { executionId: sender.runId },
    );
    assert.equal(execution.currentRun(receiver.sessionId)?.id, receiver.runId);
    assert.equal(receiverRun.signal.aborted, false);
    held.release();
    await receiverRun.result;
    const [initial, steering] = inputs(ctx, receiver.sessionId);
    assert.equal(initial?.origin.senderSessionId, parent.id);
    assert.equal(steering?.text, 'Additional instruction');
    assert.equal(steering?.origin.senderSessionId, sender.sessionId);
    assert.equal(steering?.origin.taskId, sender.runId);
    assert.equal(execution.result(receiver.sessionId, receiver.runId)?.run.inputEntryId, steering?.id);

    const message = agentTool(ctx, niece.id, 'send_message');
    await assert.rejects(
      runTool(message, 'self-message', { sessionId: niece.id, message: 'No delivery' }),
      /Choose another agent/,
    );
    const followUpInput = { sessionId: receiver.sessionId, message: 'Follow-up input', mode: 'queue' };
    const firstDelivery = await runTool(message, 'cross-level', followUpInput);
    await followUpEntered.promise;
    const replay = await runTool(message, 'cross-level', followUpInput);
    assert.deepEqual(finishedJson(replay), finishedJson(firstDelivery));
    assert.deepEqual(execution.snapshot(receiver.sessionId).queue, []);
    const historical = finishedJson(
      await runTool(senderControl, 'wait-settled-peer', { action: 'wait', ...receiver }),
    );
    assert.ok(historical && typeof historical === 'object');
    assert.partialDeepStrictEqual(historical, {
      sessionId: receiver.sessionId,
      run: { id: receiver.runId, state: 'completed' },
      answer: 'Steered answer',
    });
    const current = expectPresent(execution.currentRun(receiver.sessionId), 'follow-up run');
    assert.notEqual(current.id, receiver.runId);
    await assert.rejects(
      runTool(agentTool(ctx, parent.id, 'subagent_control'), 'stale-stop', { action: 'stop', ...receiver }),
      /No matching active run/,
    );
    assert.equal(current.signal.aborted, false);
    followUpHeld.release();
    await current.result;
    assert.equal(execution.result(receiver.sessionId, current.id)?.answer, 'Follow-up answer');
    assert.equal(inputs(ctx, receiver.sessionId).at(-1)?.origin.senderSessionId, niece.id);
    assert.equal(
      execution.hasEvent(parent.id, { namespace: 'subagents', key: current.id + ':settled' }),
      false,
    );
  },
);

test(
  'a parent reads the bounded trajectory of its child without changing it',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    t.after(held.release);
    const note = 'n'.repeat(300);
    const { app } = await fixture(t, async ({ messages }) => {
      const last = messages.at(-1);
      if (last?.content.endsWith('] Write the note'))
        return {
          text: 'Writing the note',
          tools: [{ tool: 'write', args: { path: 'note.txt', content: note } }],
        };
      if (last?.role === 'tool') {
        entered.release();
        await held.promise;
        return 'Child wrote the note';
      }
      return 'Acknowledged';
    });
    const ctx = app.runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const parent = await sessions.create();
    seedInboxPause(sessions.log(parent.id));
    const child = await spawn(ctx, parent.id, 'Write the note');
    await entered.promise;
    const childRun = expectPresent(execution.currentRun(child.sessionId), 'running child');
    const control = agentTool(ctx, parent.id, 'subagent_control');
    const read = async (steps?: number) => {
      const result = finishedJson(
        await runTool(control, 'trajectory', {
          action: 'trajectory',
          sessionId: child.sessionId,
          ...(steps === undefined ? {} : { steps }),
        }),
      );
      assert.ok(result && typeof result === 'object');
      return result as {
        sessionId: string;
        title: string;
        run?: { id: string; state: string };
        steps: {
          kind: string;
          tool?: string;
          text?: string;
          arguments?: string;
          state?: string;
          elapsedMs?: number;
        }[];
      };
    };

    const live = await read();
    assert.equal(live.sessionId, child.sessionId);
    assert.equal(live.title, 'Write the note');
    assert.deepEqual(live.run, { id: child.runId, state: 'running' });
    assert.deepEqual(
      live.steps.map(({ kind }) => kind),
      ['input', 'text', 'tool-call', 'tool-result'],
    );
    const [input, text, call, result] = live.steps;
    assert.equal(input?.text, 'Write the note');
    assert.equal(text?.text, 'Writing the note');
    assert.equal(call?.tool, 'write');
    assert.equal(call?.arguments?.length, 200);
    assert.equal(result?.tool, 'write');
    assert.equal(result?.state, 'finished');
    assert.ok(typeof live.steps[3]?.elapsedMs === 'number');
    assert.ok((result?.text?.length ?? 0) <= 200);
    const recent = await read(2);
    assert.deepEqual(
      recent.steps.map(({ kind }) => kind),
      ['tool-call', 'tool-result'],
    );
    assert.equal(childRun.signal.aborted, false);
    assert.equal(childRun.snapshot().state, 'running');

    held.release();
    await childRun.result;
    const settled = await read();
    assert.deepEqual(settled.run, { id: child.runId, state: 'completed' });
    assert.deepEqual(settled.steps.at(-1), { kind: 'text', text: 'Child wrote the note' });
  },
);

test('trajectory requires a direct child and refuses an unknown session', async (t) => {
  const { app } = await fixture(t);
  const { harnessSessions: sessions } = app.runtime.ctx;
  const parent = await sessions.create();
  const caller = await sessions.create({ ownerId: parent.id, title: 'Caller' });
  const child = await sessions.create({ ownerId: caller.id, title: 'Child' });
  const grandchild = await sessions.create({ ownerId: child.id, title: 'Grandchild' });
  const control = agentTool(app.runtime.ctx, caller.id, 'subagent_control');
  const read = (sessionId: string) =>
    runTool(control, 'trajectory-foreign', { action: 'trajectory', sessionId });
  await assert.rejects(read(parent.id), /Only a direct child/);
  await assert.rejects(read(grandchild.id), /Only a direct child/);
  await assert.rejects(read('deadbeefdeadbeef'), /Agent not found in this ownership tree/);
  await assert.rejects(read(child.id), /has no recorded steps/);
});

test('agent messages wake an idle owner without stopping the sender', { timeout: 15000 }, async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  let parentId: string;
  const { app } = await fixture(t, async ({ messages }) => {
    const last = messages.at(-1);
    if (last?.content.endsWith('] Report to owner')) {
      return { tool: 'send_message', args: { sessionId: parentId, message: 'Work started' } };
    }
    if (last?.role === 'tool') {
      entered.release();
      await held.promise;
      return 'Child done';
    }
    return 'Acknowledged';
  });
  const ctx = app.runtime.ctx;
  const { harnessConversation: execution } = ctx;
  parentId = (await ctx.harnessSessions.create()).id;
  const child = await spawn(ctx, parentId, 'Report to owner');
  await entered.promise;
  const childRun = expectPresent(execution.currentRun(child.sessionId), 'reporting child');
  await waitUntil(
    () => inputs(ctx, parentId),
    (messages) => messages.length === 1,
  );
  assert.equal(childRun.signal.aborted, false);
  assert.equal(childRun.snapshot().state, 'running');
  held.release();
  await childRun.result;
  const [notice] = await waitUntil(
    () => notices(ctx, parentId),
    (events) => events.length === 1,
  );
  assert.ok(notice);
  assert.equal(notice.key, child.runId + ':settled');
  assert.match(notice.text, /^Child run completed: Child done/);
  assert.ok(notice.text.includes(child.sessionId));
  assert.deepEqual(
    inputs(ctx, parentId).map(({ text }) => text),
    ['Work started'],
  );
  assert.deepEqual(execution.snapshot(parentId).queue, []);
});

test(
  're-enabling subagents recovers the initial settlement and restart does not repeat it',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    t.after(held.release);
    const { app } = await fixture(t, async ({ messages }) => {
      if (messages.at(-1)?.content.endsWith('] Start before disabling')) {
        entered.release();
        await held.promise;
      }
      return 'Acknowledged';
    });
    const { runtime } = app;
    const ctx = runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const parent = await sessions.create();
    const child = await spawn(ctx, parent.id, 'Start before disabling');
    await entered.promise;
    const childRun = expectPresent(execution.currentRun(child.sessionId), 'initial child run');
    await runtime.configuration.update([{ id: 'subagents', disabled: true }]);
    assert.equal(childRun.signal.aborted, false);
    held.release();
    await childRun.result;
    const saved = expectPresent(execution.result(child.sessionId, child.runId), 'initial settlement');
    assert.equal(saved.run.state, 'completed');
    assert.ok(
      sessionTools(ctx, parent.id).every(
        ({ name }) => !['spawn', 'fork', 'list_agents', 'send_message', 'subagent_control'].includes(name),
      ),
    );
    assert.deepEqual(inputs(ctx, parent.id), []);
    assert.deepEqual(execution.snapshot(parent.id).queue, []);

    await runtime.configuration.update([{ id: 'subagents', disabled: false }]);
    const [notice] = await waitUntil(
      () => notices(ctx, parent.id),
      (events) => events.length === 1,
    );
    assert.ok(notice);
    assert.ok(notice.text.includes(child.sessionId));
    assert.equal(notice.key, child.runId + ':settled');
    assert.match(notice.text, /^Child run completed/);
    await sendRun(ctx, child.sessionId, 'Follow-up after enabling');
    await waitUntil(
      () => activeRunCount(ctx),
      (count) => count === 0,
    );
    assert.deepEqual(notices(ctx, parent.id), [notice]);
    assert.deepEqual(inputs(ctx, parent.id), []);
    assert.deepEqual(execution.snapshot(parent.id).queue, []);

    await runtime.stop();
    await runtime.start();
    const restored = runtime.ctx;
    const restoredExecution = restored.harnessConversation;
    assert.deepEqual(notices(restored, parent.id), [notice]);
    assert.deepEqual(inputs(restored, parent.id), []);
    assert.deepEqual(restoredExecution.snapshot(parent.id).queue, []);
    const historical = finishedJson(
      await runTool(agentTool(restored, parent.id, 'subagent_control'), 'historical-status', {
        action: 'status',
        ...child,
      }),
    );
    assert.ok(historical && typeof historical === 'object');
    assert.deepEqual(historical, {
      sessionId: child.sessionId,
      title: 'Start before disabling',
      run: saved.run,
      answer: saved.answer,
    });
  },
);

test('restart projects an unknown creation outcome without starting another child', async (t) => {
  const { app } = await fixture(t);
  const { runtime } = app;
  const parent = await runtime.ctx.harnessSessions.create();
  const existing = await runtime.ctx.harnessSessions.create({ ownerId: parent.id, title: 'Previous child' });
  runtime.ctx.harnessSessions.log(parent.id).append(
    messageRecord({
      runId: 'interrupted-run',
      message: {
        role: 'assistant',
        timestamp: Date.now(),
        stopReason: 'toolUse',
        content: [
          {
            type: 'toolCall',
            id: 'unknown-creation',
            name: 'spawn',
            arguments: { task: 'Previous child', provider: 'local-mock' },
          },
        ],
      },
    }),
  );
  await runtime.stop();
  await runtime.start();
  const ctx = runtime.ctx;
  assert.equal(await sendRun(ctx, parent.id, 'Continue after restart'), 'Mock response');
  const recovered = modelMessages(ctx.harnessSessions.log(parent.id)).find(
    (message) => message.role === 'toolResult',
  );
  assert.equal(recovered?.toolName, 'spawn');
  assert.equal(recovered?.state, 'cancelled');
  assert.deepEqual(toolRecords(ctx.harnessConversation.history(parent.id).timeline), []);
  assert.deepEqual(ctx.harnessSessions.descendants([parent.id]), [parent.id, existing.id]);
});

test(
  'restart delivers an initial child settlement that could not be sent during shutdown',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    t.after(held.release);
    const { app } = await fixture(t, async ({ messages }) => {
      if (messages.at(-1)?.content.endsWith('] Start before shutdown')) {
        entered.release();
        await held.promise;
      }
      return 'Acknowledged';
    });
    const { runtime } = app;
    const ctx = runtime.ctx;
    const { harnessSessions: sessions, harnessConversation: execution } = ctx;
    const parent = await sessions.create();
    seedInboxPause(sessions.log(parent.id));
    const child = await spawn(ctx, parent.id, 'Start before shutdown');
    await entered.promise;
    const childRun = expectPresent(execution.currentRun(child.sessionId), 'running child');
    const closing = runtime.stop();
    try {
      await waitUntil(() => childRun.signal.aborted, Boolean);
    } finally {
      held.release();
      await closing;
    }

    await runtime.start();
    const restored = runtime.ctx.harnessConversation;
    assert.equal(restored.result(child.sessionId, child.runId)?.run.state, 'interrupted');
    const events = notices(runtime.ctx, parent.id);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.ok(event);
    assert.ok(event.text.includes(child.sessionId));
    assert.equal(event.key, child.runId + ':settled');
    assert.match(event.text, /^Child run interrupted/);
    assert.deepEqual(restored.snapshot(parent.id).queue, []);
  },
);
