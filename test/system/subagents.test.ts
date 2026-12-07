import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { isViewMessage } from '@mini-harness/conversation-execution/message';
import { messageRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import type { ToolDisplay } from '@mini-harness/conversation-execution/tool-record';
import type { RunInfo } from '@mini-harness/conversation-execution/api';
import { runTool } from '@mini-harness/tools/execution';
import type { Context } from 'mini-harness/cordis';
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
  return receipt(await runTool(agentTool(ctx, ownerId, 'spawn'), task, { task, provider: 'local-mock' }));
}

function inputs(ctx: Context, id: string) {
  return ctx.harnessConversationExecution
    .history(id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
}

test(
  'fork inherits only the history before an active tool batch and spawn starts empty',
  { timeout: 15000 },
  async (t) => {
    const forkEntered = gate();
    const releaseFork = gate();
    t.after(releaseFork.release);
    let inheritedContext: { role: string; content: string }[] = [];
    let emptyContext: typeof inheritedContext = [];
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
              { tool: 'read', args: { path: '../outside.txt' } },
              { tool: 'fork', args: { task: 'Continue with inherited context' } },
              { tool: 'spawn', args: { task: 'Start with no context' } },
            ],
          };
        }
        if (last?.content === 'At publication') return 'Follow-up answer';
        if (input?.endsWith('] Continue with inherited context')) {
          inheritedContext = messages;
          forkEntered.release();
          await releaseFork.promise;
          return 'Forked answer';
        }
        if (input?.endsWith('] Start with no context')) {
          emptyContext = messages;
          return 'Spawned answer';
        }
        return last?.role === 'tool' ? 'Batch finished' : 'Notice acknowledged';
      },
      (paths) => writeFileSync(join(paths.cwd, '..', 'outside.txt'), 'Sibling read result'),
    );
    const ctx = app.runtime.ctx;
    const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
    const root = sessions.create();
    await sendRun(ctx, root.id, 'Remember this context');
    const published = new Map<
      string,
      {
        association?: string;
        info?: RunInfo;
        snapshot?: RunInfo;
        beforeWake?: string;
        stopped: boolean;
        active?: string;
      }
    >();
    const observe = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (sessions.get(id)?.ownerId !== root.id) return;
      const association = sessions.pluginRecords<string>(id, 'subagents/initial-run', { key: 'run' })[0]
        ?.data;
      const info = execution.info(id);
      const snapshot = execution.snapshot(id).run;
      const beforeWake = execution.currentRun(id)?.id;
      const stopped = execution.stop(id, association ?? 'unknown');
      execution.send(id, { message: 'At publication', mode: 'queue', origin: { source: 'user' } });
      published.set(id, {
        association,
        info,
        snapshot,
        beforeWake,
        stopped,
        active: execution.currentRun(id)?.id,
      });
    };
    sessions.events.addEventListener('membership', observe);
    t.after(() => sessions.events.removeEventListener('membership', observe));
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
      inputs(ctx, root.id).find(({ content }) => content[0]?.text === 'Open both kinds of child'),
      'fork boundary',
    );
    assert.deepEqual(sessions.get(fork.sessionId)?.origin, { sessionId: root.id, entryId: boundary.id });
    assert.equal(sessions.get(spawned.sessionId)?.origin, null);
    for (const { sessionId, runId } of [fork, spawned]) {
      assert.partialDeepStrictEqual(published.get(sessionId), {
        association: runId,
        info: { id: runId, sessionId, state: 'queued', inputEntryId: null },
        snapshot: { id: runId, sessionId, state: 'queued', inputEntryId: null },
        beforeWake: undefined,
        stopped: false,
        active: runId,
      });
      assert.equal(sessions.get(sessionId)?.ownerId, root.id);
      assert.equal(sessions.get(sessionId)?.workspaceId, root.workspaceId);
      assert.deepEqual(toolRecords(execution.history(sessionId).timeline), []);
    }
    assert.equal(execution.currentRun(fork.sessionId)?.id, fork.runId);
    releaseFork.release();
    await waitUntil(
      () => activeRunCount(ctx),
      (count) => count === 0,
    );
    assert.equal(execution.result(fork.sessionId, fork.runId)?.answer, 'Forked answer');
    assert.equal(execution.result(spawned.sessionId, spawned.runId)?.answer, 'Spawned answer');
    for (const { sessionId, runId } of [fork, spawned]) {
      const [task, followUp] = inputs(ctx, sessionId).slice(-2);
      assert.equal(transcriptMessage(sessions.entry(sessionId, task.id))?.runId, runId);
      assert.equal(followUp?.content[0].text, 'At publication');
      assert.notEqual(transcriptMessage(sessions.entry(sessionId, followUp.id))?.runId, runId);
    }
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
  const parent = sessions.create();
  const published: string[] = [];
  const observe = (event: Event) => published.push((event as CustomEvent<string>).detail);
  sessions.events.addEventListener('membership', observe);
  t.after(() => sessions.events.removeEventListener('membership', observe));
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
        if (entry.type === 'plugin-record' && entry.namespace === 'subagents/initial-run')
          throw new Error('Could not persist the initial Run association');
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

test('an opening that fails before input acceptance stays with its original Run', async (t) => {
  const { app, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const parent = sessions.create();
  seedInboxPause(sessions.log(parent.id));
  const child = receipt(
    await runTool(agentTool(ctx, parent.id, 'spawn'), 'bad-model', {
      task: 'Opening with an unknown model',
      provider: 'missing-provider',
    }),
  );
  await execution.currentRun(child.sessionId)?.result.catch(() => {});
  const failed = expectPresent(execution.result(child.sessionId, child.runId), 'opening failure');
  assert.equal(failed.run.state, 'failed');
  assert.equal(failed.run.inputEntryId, null);
  assert.equal(execution.snapshot(child.sessionId).run?.retryable, true);
  assert.deepEqual(execution.retryInput(child.sessionId, child.runId), {
    message: 'Opening with an unknown model',
    model: { provider: 'missing-provider' },
    thinkingLevel: undefined,
    attachments: [],
    missing: [],
  });
  assert.deepEqual(inputs(ctx, child.sessionId), []);
  assert.equal(mock.requests.length, 0);
  assert.equal(await sendRun(ctx, child.sessionId, 'Follow-up after failure'), 'Mock response');
  const [followUp] = inputs(ctx, child.sessionId);
  const followUpRunId = expectPresent(
    transcriptMessage(sessions.entry(child.sessionId, followUp.id))?.runId,
    'follow-up Run',
  );
  assert.notEqual(followUpRunId, child.runId);
  assert.equal(followUp.content[0].text, 'Follow-up after failure');
  assert.equal(execution.result(child.sessionId, followUpRunId)?.run.state, 'completed');
  assert.deepEqual(inputs(ctx, child.sessionId), [followUp]);
  assert.deepEqual(execution.queue(child.sessionId), []);
  assert.equal(mock.requests.length, 1);
  assert.deepEqual(
    execution.queue(parent.id).map(({ id }) => id),
    [child.runId + ':settled'],
  );
});

test('an Interrupt at publication cancels the opening Run and starts a separate Run', async (t) => {
  const { app, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const parent = sessions.create();
  seedInboxPause(sessions.log(parent.id));
  const observe = (event: Event) => {
    const id = (event as CustomEvent<string>).detail;
    if (sessions.get(id)?.ownerId !== parent.id) return;
    execution.send(id, {
      message: 'Interrupt on publication',
      mode: 'interrupt',
      origin: { source: 'user' },
    });
  };
  sessions.events.addEventListener('membership', observe);
  t.after(() => sessions.events.removeEventListener('membership', observe));
  const child = await spawn(ctx, parent.id, 'Interrupted before input');
  const [input] = await waitUntil(
    () => inputs(ctx, child.sessionId),
    (messages) => messages.length === 1,
  );
  await execution.currentRun(child.sessionId)?.result;
  assert.partialDeepStrictEqual(execution.result(child.sessionId, child.runId), {
    run: { id: child.runId, state: 'cancelled', inputEntryId: null },
  });
  assert.equal(input.content[0].text, 'Interrupt on publication');
  const replacement = transcriptMessage(sessions.entry(child.sessionId, input.id))?.runId;
  assert.ok(replacement && replacement !== child.runId);
  assert.equal(execution.result(child.sessionId, replacement)?.run.state, 'completed');
  assert.equal(mock.requests.length, 1);
});

test('reopening a log after a failed settlement does not replay the opening input', async (t) => {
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
    harnessConversationExecution: execution,
    harnessSessionPersistence: storage,
  } = ctx;
  const parent = sessions.create();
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
          entry.key?.startsWith('settled:')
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
    assert.equal(await sendRun(ctx, child.sessionId, 'Only this input runs now'), 'Done');
    assert.equal(execution.result(child.sessionId, child.runId)?.run.state, 'interrupted');
    assert.deepEqual(
      inputs(ctx, child.sessionId).map(({ content }) => content[0].text),
      ['Run exactly once', 'Only this input runs now'],
    );
    assert.equal(mock.requests.length, 2);
    assert.deepEqual(
      execution.queue(parent.id).map(({ id }) => id),
      [child.runId + ':settled'],
    );
  } finally {
    fault.mock.restore();
  }
});

test('startup settles an opening published just before catalog acknowledgement was lost', async (t) => {
  const { app, mock } = await fixture(t);
  const { runtime } = app;
  const ctx = runtime.ctx;
  const { harnessSessions: sessions, harnessSessionPersistence: storage } = ctx;
  const parent = sessions.create();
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
    await assert.rejects(spawn(ctx, parent.id, 'Opening must not replay'), /Restart the Profile/);
  } finally {
    loseAcknowledgement.mock.restore();
  }
  assert.deepEqual(sessions.descendants([parent.id]), [parent.id]);
  const child = expectPresent(
    storage.loadCatalog().sessions.find(({ ownerId }) => ownerId === parent.id),
    'published child',
  );
  const initial = expectPresent(
    storage
      .readHistory(child)
      .find((entry) => entry.type === 'plugin-record' && entry.namespace === 'subagents/initial-run'),
    'persisted initial Run',
  );
  assert.equal(initial.type, 'plugin-record');
  const runId = initial.data;
  assert.ok(typeof runId === 'string');

  for (let restart = 0; restart < 2; restart++) {
    await runtime.stop();
    await runtime.start();
    const execution = runtime.ctx.harnessConversationExecution;
    assert.partialDeepStrictEqual(execution.result(child.id, runId), {
      run: { id: runId, state: 'interrupted', inputEntryId: null },
    });
    assert.deepEqual(execution.queue(child.id), []);
    assert.deepEqual(inputs(runtime.ctx, child.id), []);
    const [notice] = execution.queue(parent.id);
    assert.equal(execution.queue(parent.id).length, 1);
    assert.equal(notice.id, runId + ':settled');
    assert.equal(notice.origin.senderSessionId, child.id);
  }
  assert.equal(mock.requests.length, 0);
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
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const { id } = sessions.create();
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
      assert.equal(
        app.runtime.ctx.harnessConversationExecution.currentRun(child.id)?.snapshot().state,
        'waiting',
      );
      return { tool: 'subagent_control', args: { action: 'wait', sessionId: child.id } };
    }
    return last?.role === 'tool' ? 'Leaf finished' : 'Notice acknowledged';
  });
  await app.runtime.configuration.update({
    plugins: [
      {
        id: 'subagents',
        config: { maxDepth: 2, maxParallel: 1, model: { provider: 'local-mock', id: 'mock-model' } },
      },
    ],
  });
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  const root = sessions.create();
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
  assert.deepEqual(execution.history(leaf.sessionId).model, { provider: 'local-mock', id: 'mock-model' });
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
    const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
    const parent = sessions.create();
    let stopped = false;
    const stopParent = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (sessions.get(id)?.ownerId !== parent.id) return;
      const run = execution.currentRun(parent.id);
      if (run) stopped = execution.stop(parent.id, run.id);
    };
    sessions.events.addEventListener('membership', stopParent);
    t.after(() => sessions.events.removeEventListener('membership', stopParent));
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
  const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
  await app.runtime.configuration.update({ plugins: [{ id: 'subagents', config: { maxParallel: 1 } }] });
  const parent = sessions.create();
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
  assert.ok(execution.queue(cancelled.sessionId).some(({ summary }) => summary === 'Stay queued'));

  await app.runtime.configuration.update({ plugins: [{ id: 'subagents', config: { maxParallel: 2 } }] });
  await secondEntered.promise;
  await app.runtime.configuration.update({ plugins: [{ id: 'subagents', config: { maxParallel: 1 } }] });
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
    const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
    const parent = sessions.create();
    seedInboxPause(sessions.log(parent.id));
    const receiver = await spawn(ctx, parent.id, 'Original child input');
    const sender = await spawn(ctx, parent.id, 'Sender input');
    const niece = sessions.create({ ownerId: sender.sessionId, title: 'Niece' });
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
    assert.deepEqual(steering?.content, [{ type: 'text', text: 'Additional instruction' }]);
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
    assert.deepEqual(execution.queue(receiver.sessionId), []);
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
    assert.equal(execution.hasInbox(parent.id, current.id + ':settled'), false);
  },
);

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
  const { harnessConversationExecution: execution } = ctx;
  parentId = ctx.harnessSessions.create().id;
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
  const parentInputs = await waitUntil(
    () => inputs(ctx, parentId),
    (messages) => messages.length === 2,
  );
  assert.ok(
    parentInputs.every(
      ({ origin }) => origin.senderSessionId === child.sessionId && origin.taskId === child.runId,
    ),
  );
  assert.deepEqual(
    parentInputs.map(({ content }) => content[0]?.text),
    ['Work started', 'Child run completed: Child done'],
  );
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
    const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
    const parent = sessions.create();
    const child = await spawn(ctx, parent.id, 'Start before disabling');
    await entered.promise;
    const childRun = expectPresent(execution.currentRun(child.sessionId), 'initial child run');
    const disabled = runtime.configuration.update({ plugins: [{ id: 'subagents', disabled: true }] });
    try {
      await waitUntil(() => childRun.signal.aborted, Boolean);
    } finally {
      held.release();
      await disabled;
    }
    const saved = expectPresent(execution.result(child.sessionId, child.runId), 'initial settlement');
    assert.equal(saved.run.state, 'cancelled');
    assert.ok(
      sessionTools(ctx, parent.id).every(
        ({ name }) => !['spawn', 'fork', 'list_agents', 'send_message', 'subagent_control'].includes(name),
      ),
    );
    assert.deepEqual(inputs(ctx, parent.id), []);
    assert.deepEqual(execution.queue(parent.id), []);

    await runtime.configuration.update({ plugins: [{ id: 'subagents', disabled: false }] });
    const [notice] = await waitUntil(
      () => inputs(ctx, parent.id),
      (messages) => messages.length === 1,
    );
    assert.equal(notice.origin.senderSessionId, child.sessionId);
    assert.equal(notice.origin.taskId, child.runId);
    assert.match(notice.content[0].text, /^Child run cancelled/);
    await sendRun(ctx, child.sessionId, 'Follow-up after enabling');
    await waitUntil(
      () => activeRunCount(ctx),
      (count) => count === 0,
    );
    assert.deepEqual(inputs(ctx, parent.id), [notice]);
    assert.deepEqual(execution.queue(parent.id), []);

    await runtime.stop();
    await runtime.start();
    const restored = runtime.ctx;
    const restoredExecution = restored.harnessConversationExecution;
    assert.deepEqual(inputs(restored, parent.id), [notice]);
    assert.deepEqual(restoredExecution.queue(parent.id), []);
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
    });
  },
);

test('restart closes an unknown creation call without starting another child', async (t) => {
  const { app } = await fixture(t);
  const { runtime } = app;
  const parent = runtime.ctx.harnessSessions.create();
  const existing = runtime.ctx.harnessSessions.create({ ownerId: parent.id, title: 'Previous child' });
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
  const [recovered] = toolRecords(ctx.harnessConversationExecution.history(parent.id).timeline);
  assert.equal(recovered?.content.name, 'spawn');
  assert.equal(recovered.content.state, 'cancelled');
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
    const { harnessSessions: sessions, harnessConversationExecution: execution } = ctx;
    const parent = sessions.create();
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
    const restored = runtime.ctx.harnessConversationExecution;
    assert.equal(restored.result(child.sessionId, child.runId)?.run.state, 'interrupted');
    const notices = restored.queue(parent.id);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].origin.senderSessionId, child.sessionId);
    assert.equal(notices[0].origin.taskId, child.runId);
    assert.match(notices[0].summary, /^Child run interrupted/);
  },
);
