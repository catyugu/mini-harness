import assert from 'node:assert/strict';
import test from 'node:test';
import type { NativeAssistantMessage } from '@mini-harness/llm/api';
import { modelContext, replaceContext } from '@mini-harness/runs/model-context';
import {
  acceptToolResult,
  originalMessage,
  recordToolExecution,
  toolRecord,
} from '@mini-harness/runs/tool-journal';
import { fixture } from '../support/api-fixture.ts';
import { createMiniHarnessServer } from '../support/profile.ts';

const user = (content: string) => ({
  type: 'message' as const,
  message: { role: 'user' as const, content: [{ type: 'text' as const, text: content }], timestamp: 1 },
});

test('compaction and context edits change model context without deleting conversation history', async (t) => {
  const { app } = await fixture(t);
  const sessions = app.runtime.plugins.ctx.harnessSessions;
  const { id } = sessions.create();
  const log = sessions.log(id);
  log.append(user('old context'));
  const keep = log.append(user('recent context'));
  replaceContext(
    log,
    {
      replacements: [
        { start: 1, deleteCount: 1, insert: [user('redacted recent context').message], preserveSource: true },
        { start: 0, deleteCount: 1, insert: [user('Summary of earlier conversation:\nSummary').message] },
      ],
    },
    log.leafId,
  );
  assert.deepEqual(originalMessage(log, log.entry(keep.id))?.content, [
    { type: 'text', text: 'recent context' },
  ]);
  log.append(user('new question'));
  assert.deepEqual(
    log.branch().flatMap((entry) => (entry.type === 'message' ? [entry.message.content] : [])),
    ['old context', 'recent context', 'new question'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(
    modelContext(log).contextMessages.map(({ content }) => content),
    ['Summary of earlier conversation:\nSummary', 'redacted recent context', 'new question'].map((text) => [
      { type: 'text', text },
    ]),
  );
  assert.equal(modelContext(log).contextEntryIds[1], keep.id);
  assert.equal(modelContext(log).contextEntryIds.length, modelContext(log).contextMessages.length);
  const compacted = modelContext(log);
  log.revise(user('new branch'), keep.id, compacted.leafId);
  assert.deepEqual(
    modelContext(log).contextMessages.map(({ content }) => content),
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
  log.append({ type: 'message', message: call });
  log.append({ type: 'message', message: result });
  const summary = user('summary').message;
  replaceContext(
    log,
    {
      replacements: [{ start: 0, deleteCount: 2, insert: [summary] }],
    },
    log.leafId,
  );
  log.append({ type: 'message', message: call });
  log.append({ type: 'message', message: result });
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const reopened = restored.runtime.plugins.ctx.harnessSessions.log(id);
    assert.deepEqual(modelContext(reopened).contextMessages, [summary, call, result]);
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
  const raw = recordToolExecution(log, {
    role: 'toolResult',
    toolCallId: 'read-1',
    toolName: 'read',
    content: [{ type: 'text', text: content }],
    state: 'finished',
    timestamp: 1,
  });
  const accepted = acceptToolResult(log, raw.id, [{ type: 'text', text: content + ' redacted' }]);
  assert.ok(sessions.export([id])[0].log.length < 9000, 'Original content should not be duplicated');
  assert.equal(modelContext(log).leafId, accepted.id);
  const before = modelContext(log).contextMessages[0];
  assert.equal(before.role, 'toolResult');
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const reopened = restored.runtime.plugins.ctx.harnessSessions.log(id);
    assert.deepEqual(modelContext(reopened).contextMessages[0], before);
    assert.equal(reopened.entries().filter((entry) => toolRecord(entry)?.type === 'execution').length, 1);
    assert.throws(() => acceptToolResult(reopened, 'a'.repeat(32), []), /missing execution/);
  } finally {
    await restored.close();
  }
});
