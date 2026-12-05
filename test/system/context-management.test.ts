import { messageRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';
import {
  contextSplice,
  modelContext,
  modelMessages,
} from '@mini-harness/conversation-execution/model-context';
import { storedMessage } from '@mini-harness/conversation-execution/tool-journal';
import { modelAuditEntries, requestSnapshot } from '@mini-harness/conversation-execution/model-audit';
import { modelRecord } from '@mini-harness/conversation-execution/model-requests';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Type } from 'typebox';
import { defineTool } from '@mini-harness/tools/api';
import { validateRequestSnapshot } from '@mini-harness/llm/api';
import { checkpointFixture } from '../support/mock-provider.ts';
import { fixture } from '../support/api-fixture.ts';
import { conversationHistory, sendRun } from '../support/runs.ts';
import { createMiniHarnessServer } from '../support/profile.ts';
import { isViewMessage } from '@mini-harness/conversation-execution/message';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import type { InputTokenCounts } from '@mini-harness/llm/api';

import type { MockProvider } from '../support/mock-provider.ts';

const totalTokens = (counts: InputTokenCounts) => counts.system + counts.tools + counts.messages;

const settings = {
  autoCompact: true,
  triggerRatio: 0.8,
  targetRatio: 0.6,
  retainRatio: 0.16,
  summaryModel: null,
};
const summary = (content?: string) => content?.startsWith('Write a continuation checkpoint');
const withUsage = (text: string, input: number) => ({
  text,
  usage: {
    prompt_tokens: input,
    completion_tokens: 20,
    total_tokens: input + 20,
    prompt_tokens_details: { cached_tokens: 80 },
  },
});

function assertPaired(log: SessionLogPort, mock: MockProvider) {
  const requests = modelAuditEntries(log).filter(({ type }) => type === 'model-request');
  assert.ok(requests.length > 2);
  assert.equal(requests.length, mock.requests.length);
  for (const request of requests) validateRequestSnapshot(requestSnapshot(log, request.id));
}

test('provider input usage calibrates requests without audit or compounding previous estimates', async (t) => {
  const { app, request } = await fixture(t, () => withUsage('Done', 1600));
  await app.runtime.configuration.update({ entries: { 'model-audit': { disabled: true } } });
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  for (const text of ['First', 'Second', 'Third']) await sendRun(ctx, session.id, text);
  const log = ctx.harnessSessions.log(session.id);
  const recorded = log
    .entries()
    .map(modelRecord)
    .filter((entry) => entry?.type === 'model-request');
  assert.equal(recorded.length, 3);
  for (const entry of recorded.slice(1)) {
    const measurement = entry.request.inputMeasurement;
    assert.ok(measurement?.estimated);
    // Only a short exchange was added to the previous request.
    assert.ok(Math.abs(totalTokens(measurement) - 1600) < 200);
  }
});

test('a single user turn supports repeated token-budget compaction while tools execute once', async (t) => {
  let calls = 0;
  let checkpoints = 0;
  let input = 0;
  const { app, mock, request } = await fixture(t, ({ messages }) => {
    const report = (text: string) => {
      const count = Math.max(
        100,
        Math.ceil(messages.reduce((sum, message) => sum + message.content.length + 16, 0) / 4),
      );
      input += count;
      return withUsage(text, count);
    };
    if (summary(messages.at(-1)?.content)) {
      checkpoints++;
      return report(checkpointFixture + '\nComplete the task and preserve the constraints');
    }
    if (calls < 7)
      return {
        tool: 'probe',
        args: {},
        callId: 'probe-' + calls,
        text: 'Important diagnostics. '.repeat(1250),
      };
    return report('Long task completed');
  });
  const ctx = app.runtime.plugins.ctx;
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'probe',
        description: 'Run the next test step',
        parameters: Type.Object({}),
        async execute() {
          calls++;
          return {
            state: 'finished',
            content: [{ type: 'text', text: 'Probe result ' + calls }],
            elapsedMs: 12,
          };
        },
      }),
    ),
  );
  const { body: session } = await request('/sessions', 'POST', {});
  const path = '/sessions/' + session.id;
  const reply = await request(path + '/context', 'PUT', {
    ...settings,
    retainRatio: 0.1,
    targetRatio: 0.38,
    triggerRatio: 0.45,
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  await sendRun(ctx, session.id, 'Complete the task and preserve the constraints');
  assert.equal(calls, 7);
  assert.ok(checkpoints >= 2);
  const log = ctx.harnessSessions.log(session.id);
  assert.equal(
    conversationHistory(app.runtime.plugins.ctx, session.id).timeline.filter(
      (entry) => entry.type === 'message' && entry.role === 'user',
    ).length,
    1,
  );
  assert.ok(log.entries().filter(contextSplice).length >= 2);
  const submitted = conversationHistory(app.runtime.plugins.ctx, session.id).timeline.find(
    (entry) => entry.type === 'message' && entry.role === 'user',
  );
  assert.ok(
    submitted &&
      JSON.stringify(modelMessages(log)).includes('Complete the task and preserve the constraints'),
  );
  assertPaired(log, mock);

  const { body: state } = await request(path + '/context');
  assert.equal(state.turns, 1);
  assert.equal(state.steps, 8);
  assert.equal(state.toolMs, 84);
  assert.deepEqual(state.usage, {
    input: input - 80 * (checkpoints + 1),
    cacheRead: 80 * (checkpoints + 1),
    output: 20 * (checkpoints + 1),
  });
  assert.ok(state.occupancy.total < state.occupancy.window);
  assert.deepEqual(Object.values(state.assistantUsage), [state.usage]);
});

test('automatic compaction preserves the pending multimodal input and accepts a result above the soft target', async (t) => {
  let checkpoints = 0;
  const fresh = 'Fresh attachment. '.repeat(500);
  const { app, request } = await fixture(
    t,
    ({ messages }) => {
      if (summary(messages.at(-1)?.content)) {
        checkpoints++;
        assert.ok(messages.every(({ content }) => !content.includes('Fresh attachment.')));
        return 'The earlier analysis is complete.';
      }
      return 'Done';
    },
    (paths) => {
      const file = join(paths.home, 'models.json');
      const models = JSON.parse(readFileSync(file, 'utf8'));
      models.providers['local-mock'].models[0].input.push('image');
      writeFileSync(file, JSON.stringify(models));
    },
  );
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const endpoint = '/sessions/' + session.id + '/context';
  const targetRatio = 0.05;
  assert.equal(
    (
      await request(endpoint, 'PUT', {
        ...settings,
        triggerRatio: 0.15,
        targetRatio,
        retainRatio: 0.02,
      })
    ).status,
    200,
  );
  await sendRun(ctx, session.id, 'Earlier analysis. '.repeat(1800));
  assert.equal(checkpoints, 0, 'The first user message must reach the model before being compressed');
  const attachment = { name: 'sample.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  await sendRun(ctx, session.id, fresh, undefined, { attachments: [attachment] });
  assert.equal(checkpoints, 1);
  const log = ctx.harnessSessions.log(session.id);
  const submitted = log
    .branch()
    .map((entry) => ({ id: entry.id, message: transcriptMessage(entry)?.message }))
    .filter(({ message }) => message?.role === 'user')
    .at(-1);
  assert.ok(submitted?.message?.role === 'user');
  const normal = modelAuditEntries(log).filter(
    (entry) => entry.type === 'model-request' && entry.purpose === 'step',
  );
  assert.equal(normal.length, 2);
  const prepared = requestSnapshot(log, normal[1].id);
  assert.deepEqual(prepared.messages.at(-1), submitted.message);
  assert.ok(submitted.message.content.some((part) => part.type === 'image'));
  const counts = prepared.inputMeasurement;
  assert.ok(counts && totalTokens(counts) > counts.budget * targetRatio);
  assert.ok(totalTokens(counts) <= counts.budget);
  assert.ok(modelContext(log).entries.some(({ entryId }) => entryId === submitted.id));
});

test('context overflow repairs the current request and leaves raw tool results recoverable', async (t) => {
  let calls = 0,
    overflowed = false;
  let restored = false;
  let entryId = '';
  const payload = 'diagnostics '.repeat(1200);
  const { app, request } = await fixture(t, ({ messages }) => {
    const last = messages.at(-1);
    if (summary(last?.content)) return checkpointFixture;
    if (last?.content === 'Trigger a probe') return { tool: 'probe', args: {}, callId: 'first-probe' };
    if (last?.content === 'Repeat the probe') return { tool: 'probe', args: {}, callId: 'second-probe' };
    if (calls === 2 && !overflowed) {
      overflowed = true;
      assert.match(last?.content ?? '', /Tool output shortened/);
      return { overflow: 'context' };
    }
    if (last?.content === 'Read back the full diagnostic') {
      return { tool: 'read_context', args: { entry: entryId }, callId: 'read-original' };
    }
    if (last?.role === 'tool' && last.content.startsWith('diagnostics')) restored = true;
    return 'Done';
  });
  const ctx = app.runtime.plugins.ctx;
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'probe',
        description: 'Return a stable diagnostic',
        tags: ['readOnly'],
        parameters: Type.Object({}),
        async execute() {
          calls++;
          return { state: 'finished', content: [{ type: 'text', text: payload }] };
        },
      }),
    ),
  );
  const { body: session } = await request('/sessions', 'POST', {});
  await sendRun(ctx, session.id, 'Trigger a probe');
  await sendRun(ctx, session.id, 'Repeat the probe');
  assert.equal(calls, 2);
  assert.equal(overflowed, true);
  const log = ctx.harnessSessions.log(session.id);
  const latest = conversationHistory(app.runtime.plugins.ctx, session.id).timeline.find(
    (entry) => entry.type === 'message' && entry.role === 'toolResult' && entry.toolCallId === 'second-probe',
  );
  assert.ok(latest);
  entryId = latest.id;
  assert.deepEqual(storedMessage(log, log.entry(entryId))?.message.content, [
    { type: 'text', text: payload },
  ]);
  for (const entry of modelAuditEntries(log).filter(({ type }) => type === 'model-request'))
    validateRequestSnapshot(requestSnapshot(log, entry.id));
  await sendRun(ctx, session.id, 'Read back the full diagnostic');
  assert.equal(restored, true);
});

test('session overrides inherit defaults, reject invalid ratios and accept unstructured checkpoints', async (t) => {
  const { app, request, paths } = await fixture(t, ({ messages }) =>
    summary(messages.at(-1)?.content) ? 'Continue the earlier task.' : 'Answer to the task',
  );
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const path = '/sessions/' + session.id;
  assert.equal((await request(path + '/context', 'PUT', { ...settings, targetRatio: 0.85 })).status, 400);
  assert.equal((await request(path + '/context', 'PUT', { autoCompact: false })).status, 400);
  assert.equal((await request(path + '/context', 'PUT', { ...settings, autoCompact: false })).status, 200);
  await app.runtime.configuration.update({
    entries: { 'context-management': { config: { triggerRatio: 0.9 } } },
  });
  const { body: configured } = await request(path + '/context');
  assert.equal(configured.customized, true);
  assert.deepEqual(configured.settings, { ...settings, autoCompact: false });
  await sendRun(ctx, session.id, 'First request. '.repeat(60));
  await sendRun(ctx, session.id, 'Second request. '.repeat(60));
  const sessionLog = ctx.harnessSessions.log(session.id);
  const before = modelContext(sessionLog);
  const compacted = await request(path + '/compact', 'POST');
  assert.equal(compacted.status, 200, JSON.stringify(compacted.body));
  assert.ok(modelMessages(sessionLog).length < before.entries.length);
  const checkpoint = modelAuditEntries(sessionLog).find(
    (entry) => entry.type === 'model-request' && entry.purpose === 'summary',
  );
  assert.ok(checkpoint);
  assert.equal(requestSnapshot(sessionLog, checkpoint.id).maxTokens, 1024);
  const compactedContext = modelContext(sessionLog);
  assert.ok(sessionLog.entries().some((entry) => modelRecord(entry)?.type === 'model-attempt'));
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const log = restored.runtime.plugins.ctx.harnessSessions.log(session.id);
    assert.deepEqual(modelContext(log), compactedContext);
    const url = 'http://127.0.0.1:' + (await restored.listen(0)) + '/api' + path + '/context';
    const headers = { Authorization: 'Bearer ' + restored.token, 'Content-Type': 'application/json' };
    const persisted = await (await fetch(url, { headers })).json();
    assert.deepEqual(persisted.settings, { ...settings, autoCompact: false });
    assert.equal((await fetch(url, { method: 'PUT', headers, body: 'null' })).status, 200);
    const inherited = await (await fetch(url, { headers })).json();
    assert.equal(inherited.customized, false);
    assert.equal(inherited.settings.triggerRatio, 0.9);
  } finally {
    await restored.close();
  }
});

test('switching to a smaller window uses the configured summary model and segments its input', async (t) => {
  const { app, request, mock } = await fixture(
    t,
    ({ messages }) => (summary(messages.at(-1)?.content) ? checkpointFixture : 'Done'),
    (paths) => {
      const file = join(paths.home, 'models.json');
      const models = JSON.parse(readFileSync(file, 'utf8'));
      const catalog = models.providers['local-mock'].models;
      catalog.push(
        { ...catalog[0], id: 'smaller', name: 'Smaller model', contextWindow: 9000 },
        { ...catalog[0], id: 'summary', name: 'Summary model', contextWindow: 5500, maxTokens: 512 },
      );
      writeFileSync(file, JSON.stringify(models));
    },
  );
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const endpoint = '/sessions/' + session.id + '/context';
  const summaryModel = { provider: 'local-mock', id: 'summary' };
  assert.equal((await request(endpoint, 'PUT', { ...settings, summaryModel })).status, 200);
  for (let index = 0; index < 3; index++)
    await sendRun(ctx, session.id, 'Document ' + index + '\n' + 'Prior context. '.repeat(750));
  const model = { provider: 'local-mock', id: 'smaller' };
  await sendRun(ctx, session.id, 'Continue under the original constraints', undefined, { model });
  assert.equal(mock.requests.at(-1)?.model, model.id);
  assert.ok(mock.requests.filter((request) => request.model === summaryModel.id).length >= 2);
  const { body: state } = await request(endpoint);
  assert.equal(state.occupancy.window, 9000);
  assert.equal(state.occupancy.model.id, model.id);
  assert.ok(state.occupancy.total < state.occupancy.budget);
});

test('image rejection offloads all historical images and an irreducible overflow exits with a reason', async (t) => {
  let imageRequests = 0;
  const { app, request } = await fixture(
    t,
    ({ messages }) => {
      const text = messages.at(-1)?.content;
      if (text === 'Latest image' && ++imageRequests === 1) return { overflow: 'image' };
      if (text === 'Always overflow') return { overflow: 'context' };
      return 'Done';
    },
    (paths) => {
      const file = join(paths.home, 'models.json');
      const models = JSON.parse(readFileSync(file, 'utf8'));
      models.providers['local-mock'].models[0].input.push('image');
      writeFileSync(file, JSON.stringify(models));
    },
  );
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const attachment = { name: 'sample.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  for (const text of ['First image', 'Second image', 'Third image', 'Fourth image'])
    await sendRun(ctx, session.id, text, undefined, { attachments: [attachment] });
  await sendRun(ctx, session.id, 'Latest image', undefined, { attachments: [attachment] });
  assert.equal(imageRequests, 2);
  const log = ctx.harnessSessions.log(session.id);
  const images = (content: ReturnType<typeof modelMessages>) =>
    content.flatMap((message) => message.content.filter((part) => part.type === 'image'));
  assert.equal(images(modelMessages(log)).length, 1);
  const requests = modelAuditEntries(log).filter(({ type }) => type === 'model-request');
  const rejected = requestSnapshot(log, requests.at(-2)!.id);
  const repaired = requestSnapshot(log, requests.at(-1)!.id);
  assert.equal(images(rejected.messages).length, 5);
  assert.deepEqual(repaired.messages.at(-1), rejected.messages.at(-1));
  const { body: plain } = await request('/sessions', 'POST', {});
  assert.equal(
    (await request('/sessions/' + plain.id + '/context', 'PUT', { ...settings, autoCompact: false })).status,
    200,
  );
  await assert.rejects(sendRun(ctx, plain.id, 'Always overflow'), /Automatic compaction is off/);
  const failed = ctx.harnessSessions.log(plain.id);
  assert.equal(modelMessages(failed).filter(({ role }) => role === 'user').length, 1);
  assert.equal(failed.entries().filter((entry) => modelRecord(entry)?.type === 'model-attempt').length, 1);
});

test('context overflow offloads images without dropping another plugin’s prepared parameters', async (t) => {
  let attempts = 0;
  const { app, request } = await fixture(
    t,
    ({ messages }) => {
      if (summary(messages.at(-1)?.content)) assert.fail('Automatic summary is disabled');
      if (messages.at(-1)?.content === 'Latest input' && ++attempts === 1) return { overflow: 'context' };
      return 'Done';
    },
    (paths) => {
      const file = join(paths.home, 'models.json');
      const models = JSON.parse(readFileSync(file, 'utf8'));
      models.providers['local-mock'].models[0].input.push('image');
      writeFileSync(file, JSON.stringify(models));
    },
  );
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const endpoint = '/sessions/' + session.id + '/context';
  assert.equal((await request(endpoint, 'PUT', { ...settings, autoCompact: false })).status, 200);
  let preparations = 0;
  ctx.on(
    'runs/prepare-request',
    (request) => {
      preparations++;
      return { ...request, maxTokens: 512, systemPrompt: request.systemPrompt + ' [prepared]' };
    },
    { prepend: true },
  );
  const attachment = { name: 'sample.png', mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  await sendRun(ctx, session.id, 'Earlier input', undefined, { attachments: [attachment] });
  await sendRun(ctx, session.id, 'Latest input', undefined, { attachments: [attachment] });
  assert.equal(attempts, 2);
  const log = ctx.harnessSessions.log(session.id);
  const records = modelAuditEntries(log).filter((entry) => entry.type === 'model-request');
  assert.equal(records.length, 3);
  assert.equal(preparations, 2);
  const rejected = requestSnapshot(log, records[1].id);
  const repaired = requestSnapshot(log, records[2].id);
  assert.equal(rejected.maxTokens, 512);
  assert.equal(repaired.maxTokens, rejected.maxTokens);
  assert.match(rejected.systemPrompt, /\[prepared\]$/);
  assert.equal(repaired.systemPrompt, rejected.systemPrompt);
  assert.deepEqual(repaired.messages.at(-1), rejected.messages.at(-1));
  assert.ok(totalTokens(repaired.inputMeasurement!) < totalTokens(rejected.inputMeasurement!));
});

test('stopping a manual checkpoint or unloading its plugin releases the lane and preserves the branch', async (t) => {
  let started!: () => void;
  let release!: () => void;
  const nextSummary = () =>
    new Promise<void>((resolve) => {
      started = resolve;
    });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { app, request } = await fixture(t, async ({ messages }) => {
    if (summary(messages.at(-1)?.content)) {
      started();
      await hold;
      return checkpointFixture;
    }
    return 'Finished';
  });
  const ctx = app.runtime.plugins.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  await sendRun(ctx, session.id, 'First analysis. '.repeat(150));
  await sendRun(ctx, session.id, 'Next request. '.repeat(100));
  const log = ctx.harnessSessions.log(session.id);
  const before = modelContext(log);
  const endpoint = '/sessions/' + session.id;
  const entered = nextSummary();
  const compact = request(endpoint + '/compact', 'POST');
  try {
    await Promise.race([
      entered,
      compact.then((result) => {
        throw new Error('Compaction settled before cancellation: ' + JSON.stringify(result));
      }),
    ]);
    const { compacting: taskId } = (await request(endpoint + '/context')).body;
    assert.equal(typeof taskId, 'string');
    const cancel = (id: string) => request(endpoint + '/compact/' + id + '/cancel', 'POST');
    assert.deepEqual((await cancel(taskId)).body, { cancelled: true });
    assert.deepEqual((await compact).body, { cancelled: true });
    assert.deepEqual(modelContext(log), before);
    assert.equal((await request(endpoint + '/context')).body.compacting, undefined);
    const enteredAgain = nextSummary();
    const running = request(endpoint + '/compact', 'POST');
    await Promise.race([
      enteredAgain,
      running.then(() => assert.fail('Second compaction ended before unload')),
    ]);
    const { compacting: nextTaskId } = (await request(endpoint + '/context')).body;
    assert.equal(typeof nextTaskId, 'string');
    assert.notEqual(nextTaskId, taskId);
    assert.deepEqual((await cancel(taskId)).body, { cancelled: false });
    assert.equal((await request(endpoint + '/context')).body.compacting, nextTaskId);
    assert.equal(ctx.harnessConversationExecution.currentRun(session.id), undefined);
    const disabled = await request('/settings', 'PATCH', {
      entries: { 'context-management': { disabled: true } },
    });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    assert.deepEqual((await running).body, { cancelled: true });
    assert.equal(ctx.harnessConversationExecution.currentRun(session.id), undefined);
    assert.deepEqual(modelContext(log), before);
    assert.equal(await sendRun(ctx, session.id, 'Continue'), 'Finished');
  } finally {
    release();
  }
});

test('manual compaction preserves message identities and reports usage without model audit', async (t) => {
  const summaryModel = { provider: 'local-mock', id: 'summary' };
  const { app, mock, request } = await fixture(
    t,
    ({ messages }) =>
      summary(messages.at(-1)?.content) ? withUsage(checkpointFixture, 800) : withUsage('Done', 1600),
    (paths) => {
      const file = join(paths.home, 'models.json');
      const models = JSON.parse(readFileSync(file, 'utf8'));
      const catalog = models.providers[summaryModel.provider].models;
      catalog.push({ ...catalog[0], id: summaryModel.id, name: 'Summary' });
      writeFileSync(file, JSON.stringify(models));
    },
  );
  await app.runtime.configuration.update({
    entries: {
      'context-management': { config: { autoCompact: false, summaryModel } },
      'model-audit': { disabled: true },
    },
  });
  const { body: session } = await request('/sessions', 'POST', {});
  const compact = () => request('/sessions/' + session.id + '/compact', 'POST');
  const small = await compact();
  assert.equal(small.status, 400);
  assert.match(small.body.error, /Nothing to compact/);
  const log = app.runtime.plugins.ctx.harnessSessions.log(session.id);
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: { role: 'user', content: [image], timestamp: 1 },
      presentation: { userText: '', attachments: [] },
      origin: { source: 'user' },
    }),
  );
  for (let turn = 0; turn < 6; turn++)
    await sendRun(app.runtime.plugins.ctx, session.id, 'Turn ' + turn + ' ' + 'more context '.repeat(100));
  const before = conversationHistory(app.runtime.plugins.ctx, session.id).timeline.filter(isViewMessage);
  const stats = () => request('/sessions/' + session.id + '/context');
  const { body: beforeStats } = await stats();
  assert.equal(beforeStats.steps, 6);
  assert.deepEqual(beforeStats.usage, { input: 9120, cacheRead: 480, output: 120 });

  const compacted = await compact();
  assert.equal(compacted.status, 200, JSON.stringify(compacted.body));
  assert.equal(compacted.body.compacted, true);
  assert.equal(mock.requests.length, 7);
  const { body: afterStats } = await stats();
  assert.equal(afterStats.steps, 6);
  assert.deepEqual(afterStats.usage, { input: 9840, cacheRead: 560, output: 140 });
  assert.ok(afterStats.modelMs > beforeStats.modelMs);
  assert.ok(afterStats.occupancy.total < beforeStats.occupancy.total);
  assert.deepEqual(afterStats.assistantUsage, beforeStats.assistantUsage);

  const ledger = log.entries().map(modelRecord);
  const attempts = ledger.filter((entry) => entry?.type === 'model-attempt');
  const requests = ledger.filter((entry) => entry?.type === 'model-request');
  assert.deepEqual(
    attempts.map(({ requestId }) => requestId),
    requests.map(({ id }) => id),
  );
  assert.equal(requests.at(-1)?.purpose, 'summary');
  const summaryAttempt = log.entry(attempts.at(-1)!.id);
  assert.ok(summaryAttempt?.type === 'plugin-record');
  assert.equal(summaryAttempt.namespace, 'runs/model-requests');
  assert.ok(summaryAttempt.data && typeof summaryAttempt.data === 'object');
  assert.equal('summary' in summaryAttempt.data, false);
  assert.deepEqual(modelAuditEntries(log), []);
  assert.throws(() => requestSnapshot(log, requests.at(-1)!.id), /Model request not found/);
  assert.match(JSON.stringify(mock.requests.at(-1)), /Image 1 offloaded/);
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1)), /iVBORw0KGgo=/);
  assert.ok(log.entries().some((entry) => contextSplice(entry) !== undefined));
  assert.deepEqual(
    conversationHistory(app.runtime.plugins.ctx, session.id).timeline.filter(isViewMessage),
    before,
  );
  assert.ok(modelMessages(log).length < before.length);
  const projection = conversationHistory(app.runtime.plugins.ctx, session.id);
  assert.match(JSON.stringify(modelMessages(log)[0]), /Summary of earlier conversation/);
  const checkpoints = projection.timeline.filter(
    (entry) =>
      entry.type === 'record' && entry.plugin === 'context-management' && entry.kind === 'checkpoint',
  );
  assert.equal(checkpoints.length, 1);
  assert.equal(
    checkpoints[0].type === 'record' && checkpoints[0].content,
    'Summary of earlier conversation:\n' + checkpointFixture,
  );
});
