import { exportHistory } from '@mini-harness/session-jsonl';
import { savedInput, uploadClient } from '../../../../test/support/uploads.ts';
import {
  deliveredMessage,
  messageRecord,
  transcriptMessage,
  transcriptSelection,
} from '@mini-harness/session-transcript';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { scopeParentOf } from '@mini-harness/scopes';
import test from 'node:test';
import type { NativeAssistantMessage } from '@mini-harness/llm';
import { modelContext, replaceContext, modelMessages } from '@mini-harness/model-context';
import { acceptToolResult, recordToolExecution, toolExecution } from '@mini-harness/tool-journal';
import { fixture } from '../../../../test/support/api-fixture.ts';
import { sendRun } from '../../../../test/support/runs.ts';
import { expectPresent } from '../../../../test/support/required.ts';
import { createMiniHarnessServer } from '../../../../test/support/profile.ts';

const user = (content: string) => ({
  role: 'user' as const,
  content: [{ type: 'text' as const, text: content }],
  timestamp: 1,
});

test('transcript rejects invalid presentation and shares each immutable committed message', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const log = sessions.log((await sessions.create()).id);
  for (const presentation of [{ userText: 42 }, { userText: 'note', label: false }]) {
    assert.throws(
      () =>
        log.append(
          messageRecord({
            runId: 'historical-run',
            message: user('Invalid input'),
            presentation: presentation as never,
            origin: { source: 'user' },
          }),
        ),
      /Invalid transcript input presentation/,
    );
  }
  for (const model of [
    { provider: '', id: 'one' },
    { provider: 'fixture', id: '' },
  ]) {
    assert.throws(
      () =>
        messageRecord({
          runId: 'historical-run',
          message: user('invalid selection'),
          presentation: { userText: 'invalid selection' },
          origin: { source: 'user' },
          selection: { model },
        }),
      /Invalid transcript model selection/,
    );
  }
  assert.deepEqual(log.entries(), []);
  let normalizations = 0;
  const content = [{ type: 'text' as const, text: 'saved' }];
  const record = messageRecord({
    runId: 'historical-run',
    message: {
      role: 'assistant',
      content,
      timestamp: 1,
      stopReason: 'stop',
      providerData: { toJSON: () => ({ normalization: ++normalizations }) },
    },
  });
  assert.equal(normalizations, 0);
  const entry = log.append(record);
  assert.equal(normalizations, 1);
  const committed = transcriptMessage(entry)?.message;
  assert.ok(committed?.role === 'assistant');
  assert.deepEqual(committed.providerData, { normalization: 1 });
  expectPresent(content[0], 'caller content').text = 'caller edit';
  const context = modelContext(log);
  assert.strictEqual(modelContext(log), context);
  assert.strictEqual(context.entries[0]?.message, committed);
  assert.ok(Object.isFrozen(context.entries));
  assert.ok(Object.isFrozen(committed.content[0]));
  assert.deepEqual(committed.content, [{ type: 'text', text: 'saved' }]);
  const workingMessages = modelMessages(log);
  assert.strictEqual(workingMessages[0], committed);
  workingMessages.pop();
  assert.equal(modelContext(log).entries.length, 1);
});

test('compaction and context edits change model context without deleting conversation history', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const { id } = await sessions.create();
  const log = sessions.log(id);
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('old context'),
      presentation: { userText: 'old context' },
      origin: { source: 'user' },
    }),
  );
  const selection = { model: { provider: 'fixture', id: 'recent' }, thinkingLevel: 'off' as const };
  const keep = log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('recent context'),
      selection,
      presentation: { userText: 'recent context' },
      origin: { source: 'user' },
    }),
  );
  replaceContext(
    log,
    {
      replacements: [
        { start: 1, deleteCount: 1, insert: [user('redacted recent context')], preserveSource: true },
        { start: 0, deleteCount: 1, insert: [user('Summary of earlier conversation:\nSummary')] },
      ],
    },
    log.leafId,
  );
  assert.deepEqual(transcriptSelection(log), selection);
  assert.deepEqual(deliveredMessage(log, log.entry(keep.id))?.message.content, [
    { type: 'text', text: 'recent context' },
  ]);
  const nextSelection = { model: { provider: 'fixture', id: 'next' } };
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('new question'),
      selection: nextSelection,
      presentation: { userText: 'new question' },
      origin: { source: 'user' },
    }),
  );
  assert.deepEqual(
    log
      .branch()
      .map((entry) => deliveredMessage(log, entry)?.message.content)
      .filter(Boolean),
    ['old context', 'recent context', 'new question'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(
    modelMessages(log).map(({ content }) => content),
    ['Summary of earlier conversation:\nSummary', 'redacted recent context', 'new question'].map((text) => [
      { type: 'text', text },
    ]),
  );
  assert.equal(modelContext(log).entries[1]?.entryId, keep.id);
  const compacted = modelContext(log);
  log.appendAt(
    messageRecord({
      runId: 'historical-run',
      message: user('new branch'),
      presentation: { userText: 'new branch' },
      origin: { source: 'user' },
    }),
    keep.id,
    compacted.leafId,
  );
  assert.deepEqual(
    modelMessages(log).map(({ content }) => content),
    ['old context', 'recent context', 'new branch'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(modelContext(log, compacted.leafId), compacted);
  assert.deepEqual(transcriptSelection(log), selection);
  assert.deepEqual(transcriptSelection(log, compacted.leafId), nextSelection);
});

test('context replacement resets request validation to the effective messages', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const { id } = await sessions.create();
  const log = sessions.log(id);
  const call: NativeAssistantMessage = {
    role: 'assistant',
    provider: 'test',
    model: 'model',
    content: [{ type: 'toolCall', id: 'call', name: 'read', arguments: {} }],
    timestamp: 2,
    stopReason: 'toolUse',
  };
  const result = {
    role: 'toolResult' as const,
    toolCallId: 'call',
    toolName: 'read',
    content: [{ type: 'text' as const, text: 'result' }],
    state: 'finished' as const,
    timestamp: 3,
  };
  log.append(messageRecord({ message: call, runId: 'tool-run' }));
  const { role: _role, ...fact } = result;
  recordToolExecution(log, 'tool-run', fact, log.leafId!, () => [], 'accepted');
  const summary = user('summary');
  replaceContext(
    log,
    {
      replacements: [{ start: 0, deleteCount: 2, insert: [summary] }],
    },
    log.leafId,
  );
  log.append(messageRecord({ message: call, runId: 'tool-run' }));
  recordToolExecution(log, 'tool-run', fact, log.leafId!, () => [], 'accepted');
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const reopened = restored.runtime.ctx.harnessSessions.log(id);
    assert.deepEqual(modelMessages(reopened), [summary, call, result]);
  } finally {
    await restored.close();
  }
});

test('tool execution stays auditable while accepted content is stored as a compact reversible delta', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const { id } = await sessions.create();
  const log = sessions.log(id);
  const content = 'x'.repeat(7200);
  const raw = recordToolExecution(
    log,
    'tool-run',
    {
      toolCallId: 'read-1',
      toolName: 'read',
      content: [{ type: 'text', text: content }],
      state: 'finished',
      timestamp: 1,
    },
    'isolated-fact',
  );
  assert.throws(() => acceptToolResult(log, 'other-run', raw.id, []), /does not belong to this run/);
  const accepted = acceptToolResult(log, 'tool-run', raw.id, [{ type: 'text', text: content + ' redacted' }]);
  assert.equal(deliveredMessage(log, accepted)?.runId, 'tool-run');
  const exported = expectPresent(sessions.export([id])[0], 'exported session');
  assert.ok(
    exportHistory(exported.record, exported.log.entries()).length < 9000,
    'Original content should not be duplicated',
  );
  assert.equal(modelContext(log).leafId, accepted.id);
  const before = expectPresent(modelMessages(log)[0], 'tool result');
  assert.equal(before.role, 'toolResult');
  assert.ok(Object.isFrozen(before.content[0]));
  assert.strictEqual(modelMessages(log)[0], before);
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const reopened = restored.runtime.ctx.harnessSessions.log(id);
    assert.deepEqual(modelMessages(reopened)[0], before);
    assert.equal(reopened.entries().filter((entry) => toolExecution(entry) !== undefined).length, 1);
    assert.throws(() => acceptToolResult(reopened, 'tool-run', 'a'.repeat(32), []), /missing execution/);
  } finally {
    await restored.close();
  }
});

test('fork inherits complete context, accepted tool results and original uploads independently', async (t) => {
  const { app, request, finish, base, headers, mock } = await fixture(t);
  const {
    harnessSessions: sessions,
    harnessConversation: execution,
    harnessConversationPermissions: permissions,
  } = app.runtime.ctx;
  const owner = await sessions.create({ workspaceId: null });
  const source = await sessions.create({ ownerId: owner.id });
  permissions.set(owner.id, 'readOnly');
  permissions.set(source.id, 'normal');
  assert.equal(permissions.get(source.id), 'normal');
  assert.equal(permissions.effective(source.id), 'inheritedReadOnly');
  const route = '/sessions/' + source.id;
  assert.equal((await request(route + '/permissions')).body, 'inheritedReadOnly');
  assert.equal((await request(route + '/permissions', 'PATCH', { mode: 'normal' })).status, 409);
  const bytes = Buffer.from('original upload');
  const uploads = uploadClient({ base, headers });
  const { references } = await uploads.attach({ workspaceId: source.workspaceId, sessionId: source.id }, [
    { name: 'upload.txt', mimeType: 'text/plain', bytes },
  ]);
  const contentId = createHash('sha256').update(bytes).digest('hex');
  assert.equal(
    (
      await request(
        route + '/runs',
        'POST',
        {
          message: 'Keep this',
          references,
          target: { leafId: null },
        },
        uploads.credential,
      )
    ).status,
    202,
  );
  const original = (await finish(source.id)).body.run;
  const log = sessions.log(source.id);
  const call = log.append({
    ...messageRecord({
      runId: original.id,
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'read-1', name: 'read', arguments: { file: 'input.txt' } }],
        timestamp: 1,
        stopReason: 'toolUse',
      },
    }),
    displays: [
      {
        owner: { pluginId: 'reasoning', instanceId: 'reasoning' },
        kind: 'reasoning',
        title: 'Reasoning',
        content: 'Historical reasoning',
      },
    ],
  });
  const raw = recordToolExecution(
    log,
    original.id,
    {
      toolCallId: 'read-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'unfiltered output' }],
      state: 'finished',
      timestamp: 2,
    },
    log.leafId!,
  );
  const visible = acceptToolResult(log, original.id, raw.id, [{ type: 'text', text: 'accepted output' }]);
  replaceContext(
    log,
    { replacements: [{ start: 0, deleteCount: 1, insert: [user('summary')] }] },
    visible.id,
  );
  const scopedOwner = { pluginId: 'notes', instanceId: 'session:' + source.id + '/notes' };
  const privateNote = await sessions.records(source.id, scopedOwner).append({ text: 'source instance' });
  const leaf = log.append({ type: 'plugin-record', namespace: 'plugin:notes', data: { text: 'copied' } });
  permissions.set(source.id, 'readOnly');
  log.append({
    type: 'plugin-record',
    namespace: 'fixture/settings',
    key: 'current',
    category: 'state',
    data: 'after-history',
  });
  log.append({
    type: 'plugin-record',
    namespace: 'fixture/execution',
    category: 'execution',
    data: 'active',
  });
  const unused = Buffer.from('only on another branch');
  const unusedId = createHash('sha256').update(unused).digest('hex');
  const otherUpload = await savedInput(app.runtime.ctx, [
    { name: 'other.txt', mimeType: 'text/plain', bytes: unused },
  ]);
  const other = log.appendAt(
    messageRecord({
      runId: 'another-branch',
      message: user('other branch'),
      presentation: { userText: 'other branch', attachments: otherUpload.data },
      origin: { source: 'user' },
    }),
    expectPresent(log.branch()[0], 'branch root').id,
    leaf.id,
  );

  assert.equal((await request(route + '/fork', 'POST', { sourceEntryId: call.id })).status, 201);
  assert.equal((await request(route + '/fork', 'POST', { sourceEntryId: raw.id })).status, 201);
  assert.equal(
    (await request(route + '/fork', 'POST', { sourceEntryId: leaf.id, ownerId: owner.id })).status,
    400,
  );
  const { status, body: fork } = await request(route + '/fork', 'POST', { sourceEntryId: leaf.id });
  assert.equal(status, 201);
  assert.equal(fork.ownerId, null);
  assert.deepEqual(fork.origin, { sessionId: source.id, entryId: leaf.id });
  assert.equal(scopeParentOf(sessions.scope(fork.id)!), undefined);
  assert.equal(permissions.get(fork.id), 'readOnly');
  assert.deepEqual(sessions.ancestors(fork.id), []);
  assert.equal(
    sessions.pluginRecords(fork.id, 'fixture/settings', { key: 'current' })[0]?.data,
    'after-history',
  );
  assert.deepEqual(sessions.pluginRecords(fork.id, 'fixture/execution'), []);
  permissions.set(source.id, 'normal');
  assert.equal(permissions.get(fork.id), 'readOnly');

  assert.deepEqual((await request(route + '/branches')).body, {
    leafId: other.id,
    heads: [leaf.id, other.id],
  });
  assert.equal((await request(route + '/branch-history?leafId=' + leaf.id)).body.leafId, leaf.id);
  assert.deepEqual(
    (
      await request(route + '/branches/select', 'POST', {
        leafId: leaf.id,
        expectedLeafId: other.id,
      })
    ).body,
    { leafId: leaf.id, heads: [leaf.id, other.id] },
  );
  const expected = modelContext(log, leaf.id);
  const forkLog = sessions.log(fork.id);
  assert.deepEqual(modelContext(forkLog), expected);
  assert.deepEqual(execution.history(fork.id).selection, execution.history(source.id, leaf.id).selection);
  const reasoning = execution.history(fork.id).timeline.find(({ id }) => id === call.id);
  assert.equal(reasoning?.type, 'record');
  assert.equal(reasoning.runId, original.id);
  assert.ok(forkLog.entry(privateNote));
  assert.deepEqual(
    sessions.records(fork.id, { ...scopedOwner, instanceId: 'session:' + fork.id + '/notes' }).list(),
    [],
  );
  assert.deepEqual(forkLog.entry(raw.id)?.type, 'plugin-record');
  assert.equal(forkLog.entry(other.id), undefined);
  assert.deepEqual(deliveredMessage(forkLog, forkLog.entry(visible.id))?.message.content, [
    { type: 'text', text: 'accepted output' },
  ]);
  assert.equal(
    transcriptMessage(forkLog.entry(original.inputEntryId))?.messageId,
    transcriptMessage(log.entry(original.inputEntryId))?.messageId,
  );
  assert.deepEqual(execution.snapshot(fork.id).inputs, []);
  assert.equal(execution.result(fork.id, original.id), undefined);
  assert.equal(execution.info(fork.id), undefined);
  assert.throws(
    () =>
      execution.retry(fork.id, original.id, execution.history(fork.id).leafId, {
        message: 'Continue.',
        origin: { source: 'user' },
      }),
    /no longer the failed/,
  );

  const child = await sessions.fork({ sessionId: source.id, entryId: null }, { ownerId: owner.id });
  assert.equal(scopeParentOf(sessions.scope(child.id)!), sessions.runScope(owner.id));
  assert.deepEqual(execution.history(child.id).timeline, []);
  assert.deepEqual(await sessions.delete([owner.id]), [owner.id, source.id, child.id]);
  const {
    sessions: [exported],
    attachments,
  } = (await request('/sessions/export', 'POST', { ids: [fork.id] })).body;
  assert.ok(exported);
  assert.deepEqual(exported.origin, fork.origin);
  assert.deepEqual(attachments, { [contentId]: bytes.toString('base64') });
  assert.equal((await uploads.request('/sessions/' + fork.id + '/attachments/' + unusedId)).status, 404);
  await app.runtime.stop();
  await app.runtime.start();
  const live = app.runtime.ctx;
  assert.deepEqual(
    live.harnessSessions.inspectLog(fork.id, (log) => modelContext(log)),
    expected,
  );

  assert.equal(await sendRun(live, fork.id, 'Continue independently'), 'Mock response');
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1)), /Read-only attachments/);
  const executionAfterRestart = live.harnessConversation;
  const revision = await executionAfterRestart.revise(fork.id, {
    sourceEntryId: original.inputEntryId,
    expectedLeafId: executionAfterRestart.history(fork.id).leafId,
    message: 'Edit the inherited input',
  });
  assert.ok(revision);
  const task = executionAfterRestart.currentRun(fork.id);
  await task?.result;
  assert.equal(
    expectPresent(
      executionAfterRestart.result(fork.id, expectPresent(task, 'revision task').id),
      'revision settlement',
    ).run.state,
    'completed',
  );
});
