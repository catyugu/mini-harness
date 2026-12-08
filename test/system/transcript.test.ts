import { messageRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { scopeParentOf } from '@mini-harness/plugin-api/scopes';
import test from 'node:test';
import type { NativeAssistantMessage } from '@mini-harness/llm/api';
import {
  modelContext,
  replaceContext,
  modelMessages,
  storedMessage,
} from '@mini-harness/conversation-execution/model-context';
import {
  acceptToolResult,
  recordToolExecution,
  toolRecord,
} from '@mini-harness/conversation-execution/tool-journal';
import { fixture } from '../support/api-fixture.ts';
import { sendRun } from '../support/runs.ts';
import { expectPresent } from '../support/required.ts';
import { createMiniHarnessServer } from '../support/profile.ts';

const user = (content: string) => ({
  role: 'user' as const,
  content: [{ type: 'text' as const, text: content }],
  timestamp: 1,
});

test('transcript commits normalize once and model context shares the immutable message', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const log = sessions.log((await sessions.create()).id);
  let normalizations = 0;
  const content = [{ type: 'text' as const, text: 'saved' }];
  const record = messageRecord({
    runId: 'historical-run',
    message: {
      role: 'assistant',
      provider: undefined,
      model: undefined,
      usage: undefined,
      errorMessage: undefined,
      errorKind: undefined,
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
  content[0].text = 'caller edit';
  const context = modelContext(log);
  assert.strictEqual(modelContext(log), context);
  assert.strictEqual(context.entries[0].message, committed);
  assert.ok(Object.isFrozen(context.entries));
  assert.ok(Object.isFrozen(committed.content[0]));
  assert.deepEqual(committed.content, [{ type: 'text', text: 'saved' }]);
  const workingMessages = modelMessages(log);
  assert.strictEqual(workingMessages[0], committed);
  workingMessages.pop();
  assert.equal(modelContext(log).entries.length, 1);
});

test('transcript rejects attachment labels without stored upload metadata', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const log = sessions.log((await sessions.create()).id);
  for (const field of ['id', 'size']) {
    const upload = { id: 'a'.repeat(64), size: 0, name: 'note.txt', mimeType: 'text/plain' };
    Reflect.deleteProperty(upload, field);
    assert.throws(
      () =>
        log.append(
          messageRecord({
            runId: 'historical-run',
            message: user('upload'),
            presentation: { userText: 'upload', attachments: [upload] },
            origin: { source: 'user' },
            messageId: undefined,
            selection: undefined,
          }),
        ),
      /Invalid transcript input presentation/,
    );
  }
  assert.deepEqual(log.entries(), []);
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
      presentation: { userText: 'old context', attachments: [] },
      origin: { source: 'user' },
      messageId: undefined,
      selection: undefined,
    }),
  );
  const keep = log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('recent context'),
      presentation: { userText: 'recent context', attachments: [] },
      origin: { source: 'user' },
      messageId: undefined,
      selection: undefined,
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
  assert.deepEqual(storedMessage(log, log.entry(keep.id))?.message.content, [
    { type: 'text', text: 'recent context' },
  ]);
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('new question'),
      presentation: { userText: 'new question', attachments: [] },
      origin: { source: 'user' },
      messageId: undefined,
      selection: undefined,
    }),
  );
  assert.deepEqual(
    log
      .branch()
      .map((entry) => storedMessage(log, entry)?.message.content)
      .filter(Boolean),
    ['old context', 'recent context', 'new question'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(
    modelMessages(log).map(({ content }) => content),
    ['Summary of earlier conversation:\nSummary', 'redacted recent context', 'new question'].map((text) => [
      { type: 'text', text },
    ]),
  );
  assert.equal(modelContext(log).entries[1].entryId, keep.id);
  const compacted = modelContext(log);
  log.appendAt(
    messageRecord({
      runId: 'historical-run',
      message: user('new branch'),
      presentation: { userText: 'new branch', attachments: [] },
      origin: { source: 'user' },
      messageId: undefined,
      selection: undefined,
    }),
    keep.id,
    compacted.leafId,
  );
  assert.deepEqual(
    modelMessages(log).map(({ content }) => content),
    ['old context', 'recent context', 'new branch'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(modelContext(log, compacted.leafId), compacted);
});

test('context replacement resets request validation to the effective messages', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const { id } = await sessions.create();
  const log = sessions.log(id);
  const call: NativeAssistantMessage = {
    role: 'assistant',
    usage: undefined,
    errorMessage: undefined,
    errorKind: undefined,
    providerData: undefined,
    provider: 'test',
    model: 'model',
    content: [{ type: 'toolCall', id: 'call', name: 'read', arguments: {} }],
    timestamp: 2,
    stopReason: 'toolUse',
  };
  const result = {
    role: 'toolResult' as const,
    details: {},
    detailKeys: [],
    elapsedMs: undefined,
    toolCallId: 'call',
    toolName: 'read',
    content: [{ type: 'text' as const, text: 'result' }],
    state: 'finished' as const,
    timestamp: 3,
  };
  log.append(messageRecord({ message: call, runId: 'tool-run' }));
  log.append(messageRecord({ message: result, runId: 'tool-run' }));
  const summary = user('summary');
  replaceContext(
    log,
    {
      replacements: [{ start: 0, deleteCount: 2, insert: [summary] }],
    },
    log.leafId,
  );
  log.append(messageRecord({ message: call, runId: 'tool-run' }));
  log.append(messageRecord({ message: result, runId: 'tool-run' }));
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
  const raw = recordToolExecution(log, 'tool-run', {
    role: 'toolResult',
    details: {},
    detailKeys: [],
    elapsedMs: undefined,
    toolCallId: 'read-1',
    toolName: 'read',
    content: [{ type: 'text', text: content }],
    state: 'finished',
    timestamp: 1,
  });
  assert.throws(() => acceptToolResult(log, 'other-run', raw.id, []), /does not belong to this run/);
  const accepted = acceptToolResult(log, 'tool-run', raw.id, [{ type: 'text', text: content + ' redacted' }]);
  assert.equal(storedMessage(log, accepted)?.runId, 'tool-run');
  assert.ok(sessions.export([id])[0].log.length < 9000, 'Original content should not be duplicated');
  assert.equal(modelContext(log).leafId, accepted.id);
  const before = modelMessages(log)[0];
  assert.equal(before.role, 'toolResult');
  assert.ok(Object.isFrozen(before.content[0]));
  assert.strictEqual(modelMessages(log)[0], before);
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const reopened = restored.runtime.ctx.harnessSessions.log(id);
    assert.deepEqual(modelMessages(reopened)[0], before);
    assert.equal(reopened.entries().filter((entry) => toolRecord(entry)?.type === 'execution').length, 1);
    assert.throws(() => acceptToolResult(reopened, 'tool-run', 'a'.repeat(32), []), /missing execution/);
  } finally {
    await restored.close();
  }
});

test('fork inherits complete context, accepted tool results and original uploads independently', async (t) => {
  const { app, request, finish } = await fixture(t);
  const {
    harnessSessions: sessions,
    harnessConversationExecution: execution,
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
  const attachment = { name: 'upload.txt', mimeType: 'text/plain', data: bytes.toString('base64') };
  const contentId = createHash('sha256').update(bytes).digest('hex');
  assert.equal(
    (
      await request(route + '/runs', 'POST', {
        message: 'Keep this',
        attachments: [attachment],
        target: { leafId: null },
      })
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
        provider: undefined,
        model: undefined,
        usage: undefined,
        errorMessage: undefined,
        errorKind: undefined,
        providerData: undefined,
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
  const raw = recordToolExecution(log, original.id, {
    role: 'toolResult',
    details: {},
    detailKeys: [],
    elapsedMs: undefined,
    toolCallId: 'read-1',
    toolName: 'read',
    content: [{ type: 'text', text: 'unfiltered output' }],
    state: 'finished',
    timestamp: 2,
  });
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
  sessions.storeAttachments(source.id, [{ id: unusedId, bytes: unused }]);
  const other = log.appendAt(
    {
      type: 'plugin-record',
      namespace: 'plugin:notes',
      data: 'other branch',
      attachments: [unusedId],
    },
    log.branch()[0].id,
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
  assert.equal((await request(route + '/history?leafId=' + leaf.id)).body.leafId, leaf.id);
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
  assert.deepEqual(execution.history(fork.id).model, execution.history(source.id, leaf.id).model);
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
  assert.deepEqual(storedMessage(forkLog, forkLog.entry(visible.id))?.message.content, [
    { type: 'text', text: 'accepted output' },
  ]);
  assert.equal(
    transcriptMessage(forkLog.entry(original.inputEntryId))?.messageId,
    transcriptMessage(log.entry(original.inputEntryId))?.messageId,
  );
  assert.deepEqual(execution.queue(fork.id), []);
  assert.equal(execution.result(fork.id, original.id), undefined);
  assert.equal(execution.info(fork.id), undefined);
  assert.throws(() => execution.retryInput(fork.id, original.id), /no longer the failed/);

  const child = await sessions.fork({ sessionId: source.id, entryId: null }, { ownerId: owner.id });
  assert.equal(scopeParentOf(sessions.scope(child.id)!), sessions.runScope(owner.id));
  assert.deepEqual(execution.history(child.id).timeline, []);
  assert.deepEqual(await sessions.delete([owner.id]), [owner.id, source.id, child.id]);
  await app.runtime.stop();
  await app.runtime.start();

  const live = app.runtime.ctx;
  const [exported] = live.harnessSessions.export([fork.id]);
  assert.deepEqual(exported.origin, fork.origin);
  assert.deepEqual(exported.attachments, { [contentId]: attachment.data });
  assert.deepEqual(
    live.harnessSessions.inspectLog(fork.id, (log) => modelContext(log)),
    expected,
  );

  assert.equal(await sendRun(live, fork.id, 'Continue independently'), 'Mock response');
  const executionAfterRestart = live.harnessConversationExecution;
  const revision = await executionAfterRestart.reviseAndStart(fork.id, {
    sourceEntryId: original.inputEntryId,
    expectedLeafId: executionAfterRestart.history(fork.id).leafId,
    message: 'Edit the inherited input',
  });
  const task = executionAfterRestart.currentRun(fork.id);
  await task?.result;
  assert.equal(
    expectPresent(executionAfterRestart.result(fork.id, revision.id), 'revision settlement').run.state,
    'completed',
  );
});
