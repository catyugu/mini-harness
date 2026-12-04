import { displayMessage, displayRecords } from '../src/projection.ts';
import { expectPresent } from '../../../test/support/required.ts';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { NativeAssistantMessage } from '@mini-harness/llm/api';
import { SessionLog } from '../src/log.ts';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-log-'));
  const file = join(root, 'session.jsonl');
  const opened: SessionLog[] = [];
  const open = () => {
    const log = new SessionLog(file, 'conversation');
    opened.push(log);
    return log;
  };
  t.after(() => {
    for (const log of opened) log.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, file, open };
}
const user = (content: string) => ({
  type: 'message' as const,
  message: { role: 'user' as const, content: [{ type: 'text' as const, text: content }], timestamp: 1 },
});

test('native log retains model semantics and gives defensive read projections', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  const message: NativeAssistantMessage = {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'reasoning', thinkingSignature: 'signed' },
      { type: 'text', text: 'answer', textSignature: 'text-signature' },
      {
        type: 'toolCall',
        id: 'tool-1',
        name: 'test',
        arguments: { value: 1 },
        thoughtSignature: 'tool-signature',
      },
    ],
    timestamp: 2,
    provider: 'test',
    model: 'model',
    stopReason: 'toolUse',
    usage: { input: 2, output: 3, totalTokens: 5, cacheRead: 0, cacheWrite: 0 },
    providerData: { api: 'test-api', responseId: 'continuation' },
  };
  log.append(user('question'));
  log.append({ type: 'message', message });
  assert.ok(readFileSync(file, 'utf8').endsWith('\n'));
  const snapshot = log.context();
  snapshot.contextMessages.length = 0;
  const entries = log.entries();
  entries.length = 0;
  assert.equal(log.entries().length, 2);
  log.close();
  assert.deepEqual(open().context().contextMessages.at(-1), message);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('operational entries keep the transcript leaf stable and revision uses compare-and-swap', (t) => {
  const { open } = fixture(t);
  const log = open();
  const first = log.append(user('original'));
  log.append({
    type: 'plugin-record',
    owner: { pluginId: 'fixture', instanceId: 'fixture' },
    scope: 'session',
    data: { value: 'operational record' },
  });
  assert.equal(log.context().leafId, first.id);
  assert.equal(log.entries().length, 2);
  const second = log.revise(user('revised'), null, first.id);
  assert.deepEqual(
    log.context().contextMessages.map(({ content }) => content),
    ['revised'].map((text) => [{ type: 'text', text }]),
  );
  assert.throws(() => log.revise(user('stale revision'), null, first.id), /Conversation changed/);
  assert.equal(log.context().leafId, second.id);
  assert.equal(log.branch(first.id)[0].id, first.id);
  assert.deepEqual(
    log.context(first.id).contextMessages.map(({ content }) => content),
    ['original'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(log.context(null).contextMessages, []);
  assert.equal(log.context().leafId, second.id);
});

test('recovery discards only a torn final record and preserves every acknowledged record', (t) => {
  const { open, file } = fixture(t);
  let log = open();
  log.append(user('durable'));
  log.close();
  const original = readFileSync(file, 'utf8');
  appendFileSync(file, '{"version":1,"seq":2,"type":"mess');
  log = open();
  assert.equal(readFileSync(file, 'utf8'), original);
  log.append(user('after recovery'));
  log.close();
  assert.deepEqual(
    open()
      .context()
      .contextMessages.map(({ content }) => content),
    ['durable', 'after recovery'].map((text) => [{ type: 'text', text }]),
  );
});

test('complete corrupt records fail closed without truncating history', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(user('durable'));
  log.close();
  appendFileSync(file, '{"invalid":true}\n');
  const bytes = readFileSync(file);
  assert.throws(() => open(), /Corrupt session log/);
  assert.deepEqual(readFileSync(file), bytes);
});

test('checksum changes fail closed even when the record remains valid JSON', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(user('original'));
  log.close();
  writeFileSync(file, readFileSync(file, 'utf8').replace('original', 'tampered'));
  assert.throws(() => open(), /checksum/);
});

test('a writer refuses an externally changed file size without overwriting any bytes', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(user('acknowledged'));
  appendFileSync(file, 'external write\n');
  const bytes = readFileSync(file);
  assert.throws(() => log.serialize(), /size changed/);
  assert.throws(() => log.append(user('must not overwrite')), /size changed/);
  assert.throws(() => log.serialize(), /closed/);
  assert.deepEqual(readFileSync(file), bytes);
});

test('log writers reject symlinks, hardlinks, and replaced paths', (t) => {
  const { open, file, root } = fixture(t);
  const log = open();
  log.append(user('safe'));
  renameSync(file, join(root, 'old.jsonl'));
  writeFileSync(file, 'unrelated');
  assert.throws(() => log.append(user('late')), /replaced/);
  assert.throws(() => log.serialize(), /closed/);
  rmSync(file);
  symlinkSync(join(root, 'old.jsonl'), file);
  assert.throws(() => open());
  rmSync(file);
  linkSync(join(root, 'old.jsonl'), file);
  assert.throws(() => open(), /outside managed storage/);
});

test('compaction and context edits change model context without deleting conversation history', (t) => {
  const { open } = fixture(t);
  const log = open();
  log.append(user('old context'));
  const keep = log.append(user('recent context'));
  log.append({
    type: 'context-replace',
    replacements: [
      { start: 1, deleteCount: 1, insert: [user('redacted recent context').message], preserveSource: true },
      { start: 0, deleteCount: 1, insert: [user('Summary of earlier conversation:\nSummary').message] },
    ],
  });
  assert.deepEqual(log.originalMessage(keep.id)?.content, [{ type: 'text', text: 'recent context' }]);
  log.append(user('new question'));
  assert.deepEqual(
    log.branch().flatMap((entry) => (entry.type === 'message' ? [entry.message.content] : [])),
    ['old context', 'recent context', 'new question'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(
    log.context().contextMessages.map(({ content }) => content),
    ['Summary of earlier conversation:\nSummary', 'redacted recent context', 'new question'].map((text) => [
      { type: 'text', text },
    ]),
  );
  assert.equal(log.context().contextEntryIds[1], keep.id);
  assert.equal(log.context().contextEntryIds.length, log.context().contextMessages.length);
  const compacted = log.context();
  log.revise(user('new branch'), keep.id, compacted.leafId);
  assert.deepEqual(
    log.context().contextMessages.map(({ content }) => content),
    ['old context', 'recent context', 'new branch'].map((text) => [{ type: 'text', text }]),
  );
  assert.deepEqual(log.context(compacted.leafId), compacted);
});

test('context replacement resets request validation to the effective messages', (t) => {
  const { open } = fixture(t);
  const log = open();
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
  log.append({
    type: 'context-replace',
    replacements: [{ start: 0, deleteCount: 2, insert: [summary] }],
  });
  log.append({ type: 'message', message: call });
  log.append({ type: 'message', message: result });
  log.close();
  assert.deepEqual(open().context().contextMessages, [summary, call, result]);
});

test('attachments retain full model input while display keeps the submitted text and labels', (t) => {
  const { open } = fixture(t);
  const log = open();
  log.append({
    ...user('read this\n\nAttached file: "secret.txt"\ncontents'),
    presentation: { userText: 'read this', attachments: [{ name: 'secret.txt', mimeType: 'text/plain' }] },
  });
  const state = log.context();
  const entry = log.branch()[0];
  assert.ok(entry.type === 'message' && entry.message.role === 'user');
  const displayed = displayMessage(entry, entry.message);
  assert.deepEqual(displayed.content, [{ type: 'text', text: 'read this' }]);
  assert.equal(expectPresent(displayed.attachments[0], 'session attachment').name, 'secret.txt');
  assert.match(JSON.stringify(state.contextMessages[0].content), /contents/);
});

test('tool execution stays auditable while accepted content is stored as a compact reversible delta', (t) => {
  const { open, file } = fixture(t);
  let log = open();
  const content = 'x'.repeat(7200);
  const raw = log.append({
    type: 'tool-execution',
    result: {
      role: 'toolResult',
      toolCallId: 'read-1',
      toolName: 'read',
      content: [{ type: 'text', text: content }],
      state: 'finished',
      timestamp: 1,
    },
  });
  const accepted = log.acceptToolResult(raw.id, [{ type: 'text', text: content + ' redacted' }]);
  assert.ok(readFileSync(file, 'utf8').length < 9000, 'Original content should not be duplicated');
  assert.equal(log.context().leafId, accepted.id);
  const before = log.context().contextMessages[0];
  assert.equal(before.role, 'toolResult');
  log.close();
  log = open();
  assert.deepEqual(log.context().contextMessages[0], before);
  assert.equal(log.entries().filter((entry) => entry.type === 'tool-execution').length, 1);
  assert.throws(() => log.acceptToolResult('a'.repeat(32), []), /missing execution/);
});

test('display records resolve explicitly selected content on the committed branch', (t) => {
  const { open } = fixture(t);
  let log = open();
  const first = log.append(user('before'));
  const owner = { pluginId: 'notes', instanceId: 'notes' };
  const record = log.append({
    type: 'plugin-record',
    owner,
    data: { note: 'Done' },
    displays: [{ owner, kind: 'progress', title: 'Progress', source: ['data', 'note'] }],
  });
  log.close();
  log = open();
  assert.deepEqual(
    log.branch().flatMap((entry) => displayRecords(entry)),
    [
      {
        type: 'record',
        id: record.id,
        plugin: 'notes',
        instanceId: 'notes',
        kind: 'progress',
        title: 'Progress',
        content: 'Done',
      },
    ],
  );
  assert.equal(log.branch(first.id).flatMap((entry) => displayRecords(entry)).length, 0);
  assert.deepEqual(
    log.context().contextMessages.map(({ content }) => content),
    ['before'].map((text) => [{ type: 'text', text }]),
  );
});
