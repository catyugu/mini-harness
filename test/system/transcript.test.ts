import { messageRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { NativeAssistantMessage } from '@mini-harness/llm/api';
import {
  modelContext,
  replaceContext,
  modelMessages,
} from '@mini-harness/conversation-execution/model-context';
import {
  acceptToolResult,
  storedMessage,
  recordToolExecution,
  toolRecord,
} from '@mini-harness/conversation-execution/tool-journal';
import { fixture } from '../support/api-fixture.ts';
import { createMiniHarnessServer } from '../support/profile.ts';

const user = (content: string) => ({
  role: 'user' as const,
  content: [{ type: 'text' as const, text: content }],
  timestamp: 1,
});

test('transcript commits normalize once and model context shares the immutable message', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const log = sessions.log(sessions.create().id);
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
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const log = sessions.log(sessions.create().id);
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
          }),
        ),
      /Invalid transcript input presentation/,
    );
  }
  assert.deepEqual(log.entries(), []);
});

test('compaction and context edits change model context without deleting conversation history', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const { id } = sessions.create();
  const log = sessions.log(id);
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('old context'),
      presentation: { userText: 'old context', attachments: [] },
      origin: { source: 'user' },
    }),
  );
  const keep = log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('recent context'),
      presentation: { userText: 'recent context', attachments: [] },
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
  assert.deepEqual(storedMessage(log, log.entry(keep.id))?.message.content, [
    { type: 'text', text: 'recent context' },
  ]);
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: user('new question'),
      presentation: { userText: 'new question', attachments: [] },
      origin: { source: 'user' },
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
  log.fork(
    messageRecord({
      runId: 'historical-run',
      message: user('new branch'),
      presentation: { userText: 'new branch', attachments: [] },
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
});

test('context replacement resets request validation to the effective messages', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const { id } = sessions.create();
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
    const reopened = restored.runtime.plugins.ctx.harnessSessions.log(id);
    assert.deepEqual(modelMessages(reopened), [summary, call, result]);
  } finally {
    await restored.close();
  }
});

test('tool execution stays auditable while accepted content is stored as a compact reversible delta', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const { id } = sessions.create();
  const log = sessions.log(id);
  const content = 'x'.repeat(7200);
  const raw = recordToolExecution(log, 'tool-run', {
    role: 'toolResult',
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
    const reopened = restored.runtime.plugins.ctx.harnessSessions.log(id);
    assert.deepEqual(modelMessages(reopened)[0], before);
    assert.equal(reopened.entries().filter((entry) => toolRecord(entry)?.type === 'execution').length, 1);
    assert.throws(() => acceptToolResult(reopened, 'tool-run', 'a'.repeat(32), []), /missing execution/);
  } finally {
    await restored.close();
  }
});
