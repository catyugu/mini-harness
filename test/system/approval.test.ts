import type { Context } from '@catyugu/mini-harness/cordis';
import { runTool } from '@mini-harness/tools/execution';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import { toolRecords } from '../support/runs.ts';
import { pendingApproval, decideApproval } from '../support/approval.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

function registerApprovalTool(ctx: Context) {
  return ctx.harnessTools.register({
    name: 'approval_fixture',
    resolve(id) {
      return {
        name: 'approval_fixture',
        access: 'normal',
        description: 'An independently provided operation',
        parameters: { type: 'object' },
        async execute(args, context) {
          return ctx.harnessApprovals.request(
            id,
            {
              key: 'fixture/' + (args.key ?? 'operation'),
              source: 'Fixture',
              title: 'Approve fixture',
              message: 'Perform the fixture operation',
            },
            context,
            () => ({ state: 'finished', content: [] }),
          );
        },
      };
    },
  });
}

function approvalTool(ctx: Context, id: string) {
  return expectPresent(
    ctx.harnessTools.list({ resourceId: id }).find(({ name }) => name === 'approval_fixture'),
    'approval tool',
  );
}

test('Approval owns decisions, grants, expiry and cancellation without Terminal', async (t) => {
  const { app, request } = await fixture(t);
  await app.runtime.configuration.update([{ id: 'terminal', disabled: true }]);
  const ctx = app.runtime.ctx;
  t.after(registerApprovalTool(ctx));
  const sessions = ctx.harnessSessions;
  const { id } = await sessions.create();
  const invoke = (session = id, key = 'operation') =>
    runTool(approvalTool(ctx, session), 'fixture', { key }, { signal: AbortSignal.timeout(5000) });
  const decide = async (choice: 'once' | 'session' | 'deny', operation: Promise<unknown>) => {
    const approval = await pendingApproval(request);
    assert.equal(approval.message, 'Perform the fixture operation');
    assert.equal('key' in approval, false);
    assert.equal('choices' in approval, false);
    assert.equal('expiresAt' in approval, false);
    assert.ok(approval.remainingMs > 0);
    await decideApproval(request, approval.id, choice);
    return operation;
  };
  const denied = invoke();
  const pending = await pendingApproval(request);
  assert.equal((await request('/approvals', 'POST', { id: pending.id, choice: 'automatic' })).status, 400);
  await decideApproval(request, pending.id, 'deny');
  assert.equal((await denied).state, 'denied');
  assert.match(JSON.stringify((await denied).content), /Do not retry or circumvent/i);
  await decide('once', invoke());
  const remembered = invoke();
  await decide('session', remembered);
  assert.equal((await remembered).state, 'finished');
  assert.equal((await invoke()).state, 'finished');
  const fork = await sessions.fork({ sessionId: id, entryId: null });
  assert.equal((await invoke(fork.id)).state, 'finished');
  const child = await sessions.create({ ownerId: id });
  const cancelled = assert.rejects(invoke(child.id));
  assert.equal((await pendingApproval(request)).sessionId, child.id);
  await sessions.delete([child.id]);
  await cancelled;
  const automatic = invoke(id, 'automatic-operation');
  await pendingApproval(request);
  ctx.harnessApprovals.setMode(id, 'automatic');
  assert.equal((await automatic).state, 'finished');
  const stale = approvalTool(ctx, id);
  ctx.harnessConversationPermissions.set(id, 'readOnly');
  assert.equal((await runTool(stale, 'denied', {})).state, 'denied');
  ctx.harnessConversationPermissions.set(id, 'normal');
  ctx.harnessApprovals.setMode(id, 'standard');
  await app.runtime.configuration.update([{ id: 'approval', config: { timeoutMs: 50 } }]);
  const start = Date.now();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const expired = invoke(id, 'expired-operation');
  await new Promise((done) => setImmediate(done));
  const expiring = expectPresent(ctx.harnessApprovals.list()[0], 'expiring approval');
  assert.equal('expiresAt' in expiring, false);
  assert.equal(expiring.remainingMs, 50);
  t.mock.timers.tick(49);
  const beforeTimeout = expectPresent(ctx.harnessApprovals.list()[0], 'approval before its timeout');
  assert.equal(beforeTimeout.remainingMs, 1, 'the remaining duration decreases with the server clock');
  t.mock.timers.tick(1);
  assert.equal((await expired).state, 'denied');
  assert.match(JSON.stringify((await expired).content), /approval expired.*Do not immediately retry/i);
  const late = invoke(id, 'late-operation');
  await new Promise((done) => setImmediate(done));
  const lateApproval = expectPresent(ctx.harnessApprovals.list()[0], 'late approval');
  assert.equal(lateApproval.remainingMs, 50);
  t.mock.timers.setTime(start + 100);
  assert.throws(() => ctx.harnessApprovals.decide(lateApproval.id, 'once'), /no longer pending/);
  assert.equal((await late).state, 'denied');
  t.mock.timers.reset();
  assert.deepEqual((await request('/approvals')).body, []);
});

test('a child conversation follows the approval mode of the run that created it', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  t.after(registerApprovalTool(ctx));
  const sessions = ctx.harnessSessions;
  const approve = (id: string) => ctx.harnessApprovals.setMode(id, 'automatic');
  const parent = await sessions.create();
  const child = await sessions.create({ ownerId: parent.id });
  const invoke = (id: string, key: string) =>
    runTool(approvalTool(ctx, id), 'fixture', { key }, { signal: AbortSignal.timeout(5000) });
  const asks = async (id: string, key: string) => {
    const operation = invoke(id, key);
    await decideApproval(request, (await pendingApproval(request)).id, 'deny');
    assert.equal((await operation).state, 'denied');
  };
  await asks(child.id, 'standard-parent');
  approve(parent.id);
  assert.equal(ctx.harnessApprovals.getMode(child.id), 'automatic');
  assert.equal((await invoke(child.id, 'inherited')).state, 'finished');
  ctx.harnessApprovals.setMode(parent.id, 'standard');
  assert.equal(ctx.harnessApprovals.getMode(child.id), 'standard');
  await asks(child.id, 'follows-parent');
  approve(child.id);
  assert.equal((await invoke(child.id, 'own-mode')).state, 'finished');
  ctx.harnessApprovals.setMode(parent.id, 'standard');
  assert.equal((await invoke(child.id, 'own-mode-wins')).state, 'finished');
  await app.runtime.configuration.update([{ id: 'approval', config: { defaultMode: 'automatic' } }]);
  const stricter = await sessions.create({ ownerId: parent.id });
  assert.equal(ctx.harnessApprovals.getMode(stricter.id), 'standard');
  await asks(stricter.id, 'configured-default');
});

test('the configured default applies only to new conversations', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  t.after(registerApprovalTool(ctx));
  const sessions = ctx.harnessSessions;
  const existing = await sessions.create();
  const pending = runTool(
    approvalTool(ctx, existing.id),
    'fixture',
    {},
    { signal: AbortSignal.timeout(5000) },
  );
  const approval = await pendingApproval(request);
  await app.runtime.configuration.update([{ id: 'approval', config: { defaultMode: 'automatic' } }]);
  assert.equal(ctx.harnessApprovals.getMode(existing.id), 'standard');
  await decideApproval(request, approval.id, 'once');
  assert.equal((await pending).state, 'finished');
  const before = sessions.list();
  const remove = ctx.on('session/initialize', () => {
    throw new Error('Initialization failed');
  });
  try {
    await assert.rejects(sessions.create(), /Initialization failed/);
  } finally {
    remove();
  }
  assert.deepEqual(sessions.list(), before);
  const fresh = await sessions.create();
  assert.equal(ctx.harnessApprovals.getMode(fresh.id), 'automatic');
  const published: { id: string; mode: string; access: string }[] = [];
  t.after(
    ctx.on('session/membership-changed', (id) => {
      published.push({
        id,
        mode: ctx.harnessApprovals.getMode(id),
        access: ctx.harnessConversationPermissions.effective(id),
      });
    }),
  );
  const invalid = await request('/sessions', 'POST', { options: { permissions: 'always' } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(published, []);
  const created = await request('/sessions', 'POST', {
    options: { 'approval-mode': 'standard', permissions: 'readOnly' },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(published, [{ id: created.body.id, mode: 'standard', access: 'readOnly' }]);
  const oldFork = await sessions.fork({ sessionId: existing.id, entryId: null });
  assert.equal(ctx.harnessApprovals.getMode(oldFork.id), 'standard');
  await app.runtime.configuration.update([{ id: 'approval', config: { defaultMode: 'standard' } }]);
  assert.equal(ctx.harnessApprovals.getMode(fresh.id), 'automatic');
  const fork = await sessions.fork({ sessionId: fresh.id, entryId: null });
  assert.equal(ctx.harnessApprovals.getMode(fork.id), 'automatic');
  assert.equal(ctx.harnessApprovals.getMode((await sessions.create()).id), 'standard');
  ctx.harnessApprovals.setMode(fresh.id, 'standard');
  assert.equal(ctx.harnessApprovals.getMode(fresh.id), 'standard');
  assert.equal(ctx.harnessApprovals.getMode(fork.id), 'automatic');
});

test(
  'pending approvals hold preaccepted input and new plugin notifications until all settle',
  { timeout: 15000 },
  async (t) => {
    const { promise: releaseModel, resolve: release } = Promise.withResolvers<void>();
    const { promise: entered, resolve: requestStarted } = Promise.withResolvers<void>();
    t.after(() => release());
    const controller = new AbortController();
    t.after(() => controller.abort());
    const { app, request, mock } = await fixture(t, async ({ messages }) => {
      if (messages.at(-1)?.content === 'Hold this Run') {
        requestStarted();
        await releaseModel;
        return { tool: 'read', args: { path: 'steering.txt' } };
      }
      return 'Continued';
    });
    const ctx = app.runtime.ctx;
    const { id } = await ctx.harnessSessions.create();
    const workspace = ctx.harnessWorkspaces.get(
      expectPresent(ctx.harnessWorkspaces.defaultId, 'default workspace'),
    ).path;
    writeFileSync(join(workspace, 'steering.txt'), 'The read tool ran.');
    const execution = ctx.harnessConversation;
    execution.send(id, { message: 'Hold this Run', origin: { source: 'user' } });
    const run = expectPresent(execution.currentRun(id), 'held Run');
    await entered;
    const queued = execution.send(id, {
      message: 'Preaccepted inbox reply',
      mode: 'steer',
      origin: { source: 'user' },
    });
    t.after(registerApprovalTool(ctx));
    const approvals = ['one', 'two'].map((callId) =>
      runTool(approvalTool(ctx, id), callId, {}, { signal: controller.signal }),
    );
    for (const approval of approvals) void approval.catch(() => {});
    const { body: pending } = await waitUntil(
      () => request('/approvals'),
      ({ body }) => body.length === 2,
    );
    for (const mode of ['queue', 'steer', 'interrupt'] as const)
      assert.throws(
        () => execution.send(id, { message: 'Rejected input', mode, origin: { source: 'user' } }),
        /approval is pending/,
      );
    assert.equal(
      (
        await request('/sessions/' + id + '/questions', 'POST', {
          runId: run.id,
          callId: 'unknown',
          answers: [],
        })
      ).status,
      409,
    );
    const taskNotice = execution.send(id, {
      message: 'Background task finished',
      origin: { source: 'task', taskId: 'background-task' },
      mode: 'queue',
    });
    const agentNotice = execution.send(id, {
      message: 'Child agent finished',
      origin: { source: 'agent', senderSessionId: 'child' },
      mode: 'steer',
    });
    const pluginNotice = execution.send(id, { message: 'Plugin finished' });
    const assertPending = () => {
      const snapshot = execution.snapshot(id);
      assert.deepEqual(
        snapshot.timeline.filter((entry) => entry.type === 'input').map(({ id }) => id),
        [queued, agentNotice],
      );
      assert.deepEqual(
        snapshot.queue.map(({ id }) => id),
        [taskNotice, pluginNotice],
      );
    };
    assertPending();

    release();
    const records = await waitUntil(
      () => toolRecords(execution.history(id).timeline),
      (records) => records.some(({ content }) => content.name === 'read'),
    );
    assert.equal(records.find(({ content }) => content.name === 'read')?.content.state, 'finished');
    await decideApproval(request, pending[0].id, 'deny');
    assertPending();
    assert.equal(mock.requests.length, 1);
    await decideApproval(request, pending[1].id, 'deny');
    await Promise.all(approvals);
    await run.result;
    await waitUntil(
      () => execution.snapshot(id).queue,
      (queue) => queue.length === 0,
    );
    await execution.currentRun(id)?.result;
    assert.deepEqual(
      execution
        .history(id)
        .timeline.flatMap((entry) => (entry.type === 'message' && entry.role === 'user' ? [entry.text] : [])),
      [
        'Hold this Run',
        'Preaccepted inbox reply',
        'Child agent finished',
        'Background task finished',
        'Plugin finished',
      ],
    );
    const messages = JSON.stringify(mock.requests.at(-1)?.messages);
    for (const text of [
      'Preaccepted inbox reply',
      'Background task finished',
      'Child agent finished',
      'Plugin finished',
    ])
      assert.ok(messages.includes(text), text);
  },
);

test('an internal interrupt takes effect once approval clears', { timeout: 15000 }, async (t) => {
  const { app, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.content === 'Request approval' ? { tool: 'approval_fixture', args: {} } : 'Continued',
  );
  t.after(registerApprovalTool(app.runtime.ctx));
  const { harnessSessions: sessions, harnessConversation: execution } = app.runtime.ctx;
  const { id } = await sessions.create();
  execution.send(id, { message: 'Request approval', origin: { source: 'user' } });
  const run = expectPresent(execution.currentRun(id), 'approval Run');
  const approval = await pendingApproval(request);
  const messageId = execution.send(id, { message: 'Interrupt after approval', mode: 'interrupt' });
  assert.equal(run.signal.aborted, false);
  assert.equal(execution.snapshot(id).queue[0]?.id, messageId);
  await decideApproval(request, approval.id, 'deny');
  await assert.rejects(run.result, /Interrupted by a new message/);
  await waitUntil(
    () => execution.info(id),
    (next) => next?.id !== run.id && next?.state === 'completed',
  );
  assert.deepEqual(execution.snapshot(id).queue, []);
});
