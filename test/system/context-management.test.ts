import { savedInput } from '../support/uploads.ts';
import { prepareInput } from '@mini-harness/input/prepare';
import { deliveredMessage, transcriptMessage } from '@mini-harness/conversation';
import { contextSplice, modelContext, modelMessages } from '@mini-harness/conversation/model-context';
import { modelAuditEntries, requestSnapshot } from '@mini-harness/model-audit';
import { modelRecord } from '@mini-harness/conversation/model-requests';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Type } from 'typebox';
import { defineTool } from '@mini-harness/tools';
import { validateRequestSnapshot } from '@mini-harness/llm';
import {
  checkpointFixture,
  readProviderConfiguration,
  writeProviderConfiguration,
} from '../support/mock-provider.ts';
import { fixture } from '../support/api-fixture.ts';
import { historicalMessage, conversationHistory, sendRun } from '../support/runs.ts';
import { createMiniHarnessServer } from '../support/profile.ts';
import { isViewMessage } from '@mini-harness/conversation/message';
import type { SessionLogPort } from '@mini-harness/sessions/log-api';
import type { InputTokenCounts } from '@mini-harness/llm';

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
  await app.runtime.configuration.update([{ id: 'model-audit', disabled: true }]);
  const ctx = app.runtime.ctx;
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
  const ctx = app.runtime.ctx;
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'probe',
        access: 'always',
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
    settings: {
      ...settings,
      retainRatio: 0.1,
      targetRatio: 0.38,
      triggerRatio: 0.45,
    },
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  await sendRun(ctx, session.id, 'Complete the task and preserve the constraints');
  assert.equal(calls, 7);
  assert.ok(checkpoints >= 2);
  const log = ctx.harnessSessions.log(session.id);
  assert.equal(
    conversationHistory(app.runtime.ctx, session.id).timeline.filter(
      (entry) => entry.type === 'message' && entry.role === 'user',
    ).length,
    1,
  );
  assert.ok(log.entries().filter(contextSplice).length >= 2);
  const submitted = conversationHistory(app.runtime.ctx, session.id).timeline.find(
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

  const execution = ctx.harnessConversation;
  const run = execution.info(session.id);
  assert.ok(run);
  const checkpointGroups = (id: string) =>
    execution
      .history(id)
      .timeline.flatMap((entry) =>
        entry.type === 'record' && entry.plugin === 'context-management' && entry.kind === 'checkpoint'
          ? [{ id: entry.id, runId: entry.runId }]
          : [],
      );
  const sourceGroups = checkpointGroups(session.id);
  assert.ok(sourceGroups.length >= 2);
  assert.ok(sourceGroups.every(({ runId }) => runId === run.id));
  const fork = await ctx.harnessSessions.fork({ sessionId: session.id, entryId: log.leafId });
  assert.deepEqual(checkpointGroups(fork.id), sourceGroups);
  assert.equal(execution.info(fork.id), undefined);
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
      const models = readProviderConfiguration(paths.home);
      models.models[0]!.input.push('image');
      writeProviderConfiguration(paths.home, models);
    },
  );
  const ctx = app.runtime.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const endpoint = '/sessions/' + session.id + '/context';
  const targetRatio = 0.05;
  assert.equal(
    (
      await request(endpoint, 'PUT', {
        settings: {
          ...settings,
          triggerRatio: 0.15,
          targetRatio,
          retainRatio: 0.02,
        },
      })
    ).status,
    200,
  );
  const earlier = await savedInput(ctx, [
    { name: 'earlier.txt', mimeType: 'text/plain', bytes: Buffer.from('Old context') },
  ]);
  await sendRun(ctx, session.id, 'Earlier analysis. '.repeat(1800), undefined, { compose: () => [earlier] });
  assert.equal(checkpoints, 0, 'The first user message must reach the model before being compressed');
  const attachment = {
    name: 'sample.png',
    mimeType: 'image/png',
    bytes: Buffer.from('iVBORw0KGgo=', 'base64'),
  };
  const part = await savedInput(ctx, [attachment]);
  await sendRun(ctx, session.id, fresh, undefined, { compose: () => [part] });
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
  const entry = normal[1];
  assert.ok(entry);
  const prepared = requestSnapshot(log, entry.id);
  const projected = prepared.messages.at(-1);
  assert.ok(projected?.role === 'user');
  assert.deepEqual(projected.content.slice(0, -1), submitted.message.content);
  assert.match(JSON.stringify(projected.content.at(-1)), /sample\.png.*inline image/);
  assert.ok(!JSON.stringify(prepared.messages).includes(earlier.data[0]!.id));
  assert.doesNotMatch(JSON.stringify(entry.messagesPatch), /iVBORw0KGgo=/);
  assert.ok(submitted.message.content.some((part) => part.type === 'image'));
  const counts = prepared.inputMeasurement;
  assert.ok(counts && totalTokens(counts) > counts.budget * targetRatio);
  assert.ok(totalTokens(counts) <= counts.budget);
  assert.ok(modelContext(log).entries.some(({ entryId }) => entryId === submitted.id));
});

test('model projection keeps attachment paths with their message until its content is replaced', async (t) => {
  const { app, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const session = await ctx.harnessSessions.create();
  const log = ctx.harnessSessions.log(session.id);
  const message = { role: 'user', timestamp: 1, content: [{ type: 'text', text: 'Identical' }] } as const;
  async function seed(name: string) {
    const part = await savedInput(ctx, [{ name, mimeType: 'text/plain', bytes: Buffer.from(name) }]);
    const { original } = prepareInput('', [part]);
    const entry = log.append(
      historicalMessage({
        runId: name,
        message,
        presentation: original,
        origin: { source: 'user' },
      }),
    );
    return { entryId: entry.id, id: part.data[0]!.id };
  }
  const removed = await seed('removed.txt');
  const kept = await seed('kept.txt');
  let rewrite = false;
  t.after(
    ctx.on('runs/project-messages', (entries) =>
      entries
        .filter(({ entryId }) => entryId !== removed.entryId)
        .map((entry) =>
          rewrite && entry.entryId === kept.entryId
            ? { ...entry, message: { ...message, content: [{ type: 'text', text: 'Rewritten' }] } }
            : entry,
        ),
    ),
  );
  for (const text of ['Check equal sources', 'Check rewritten source']) {
    await sendRun(ctx, session.id, text);
    const prompt = JSON.stringify(mock.requests.at(-1)?.messages);
    assert.equal(prompt.includes(kept.id), !rewrite);
    assert.ok(!prompt.includes(removed.id));
    assert.match(prompt, rewrite ? /Rewritten/ : /Identical/);
    rewrite = true;
  }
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
      assert.doesNotMatch(last?.content ?? '', /display metadata marker/);
      return { overflow: 'context' };
    }
    if (last?.content === 'Read back the full diagnostic') {
      return { tool: 'read_context', args: { entry: entryId }, callId: 'read-original' };
    }
    if (last?.role === 'tool' && last.content.startsWith('diagnostics')) restored = true;
    return 'Done';
  });
  const ctx = app.runtime.ctx;
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'probe',
        access: 'always',
        description: 'Return a stable diagnostic',
        parameters: Type.Object({}),
        async execute() {
          calls++;
          return {
            state: 'finished',
            content: [{ type: 'text', text: payload }],
            details: { stdoutOverflow: 'display metadata marker' },
          };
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
  const latest = log.branch().find((entry) => {
    const message = deliveredMessage(log, entry)?.message;
    return message?.role === 'toolResult' && message.toolCallId === 'second-probe';
  });
  assert.ok(latest);
  entryId = latest.id;
  assert.deepEqual(deliveredMessage(log, log.entry(entryId))?.message.content, [
    { type: 'text', text: payload },
  ]);
  for (const entry of modelAuditEntries(log).filter(({ type }) => type === 'model-request'))
    validateRequestSnapshot(requestSnapshot(log, entry.id));
  await sendRun(ctx, session.id, 'Read back the full diagnostic');
  assert.equal(restored, true);
});

test('session overrides inherit defaults, reject invalid ratios and accept unstructured checkpoints', async (t) => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let hold = true;
  const { app, request, paths } = await fixture(t, async ({ messages }) => {
    if (!summary(messages.at(-1)?.content)) return 'Answer to the task';
    if (hold) {
      entered.resolve();
      await release.promise;
    }
    return 'Continue the earlier task.';
  });
  const ctx = app.runtime.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const path = '/sessions/' + session.id;
  assert.equal(
    (await request(path + '/context', 'PUT', { settings: { ...settings, targetRatio: 0.85 } })).status,
    400,
  );
  assert.equal((await request(path + '/context', 'PUT', { settings: { autoCompact: false } })).status, 400);
  assert.equal(
    (await request(path + '/context', 'PUT', { settings: { ...settings, autoCompact: false } })).status,
    200,
  );
  await app.runtime.configuration.update([{ id: 'context-management', config: { triggerRatio: 0.9 } }]);
  const { body: configured } = await request(path + '/context');
  assert.equal(configured.customized, true);
  assert.deepEqual(configured.settings, { ...settings, autoCompact: false });
  await sendRun(ctx, session.id, 'First request. '.repeat(60));
  await sendRun(ctx, session.id, 'Second request. '.repeat(60));
  const sessionLog = ctx.harnessSessions.log(session.id);
  const before = modelContext(sessionLog);
  const pending = request(path + '/compact', 'POST');
  try {
    await entered.promise;
    const active = ctx.harnessConversation.snapshot(session.id);
    assert.equal(active.run?.state, 'completed');
    assert.equal(active.summary.task?.state, 'running');
    assert.ok(active.records.some((record) => record.activity));
    const task = active.summary.task;
    assert.ok(task);
    assert.equal(ctx.harnessConversation.stop(session.id, task.id), true);
    assert.equal((await pending).body.outcome, 'cancelled');
    assert.equal(ctx.harnessConversation.snapshot(session.id).summary.task, undefined);
    assert.equal(ctx.harnessConversation.snapshot(session.id).records.length, 0);
    assert.deepEqual(modelContext(sessionLog), before);
  } finally {
    hold = false;
    release.resolve();
  }
  const compacted = await request(path + '/compact', 'POST');
  assert.equal(compacted.status, 200, JSON.stringify(compacted.body));
  assert.equal(compacted.body.outcome, 'compacted');
  assert.ok(modelMessages(sessionLog).length < before.entries.length);
  const checkpoint = modelAuditEntries(sessionLog).find(
    (entry) => entry.type === 'model-request' && entry.purpose === 'summary',
  );
  assert.ok(checkpoint);
  const summaryLimit = requestSnapshot(sessionLog, checkpoint.id).maxTokens;
  assert.ok(summaryLimit && summaryLimit > 0 && summaryLimit <= 1024);
  const compactedContext = modelContext(sessionLog);
  assert.ok(sessionLog.entries().some((entry) => modelRecord(entry)?.type === 'model-attempt'));
  await app.close();
  const restored = await createMiniHarnessServer(paths);
  try {
    const log = restored.runtime.ctx.harnessSessions.log(session.id);
    assert.deepEqual(modelContext(log), compactedContext);
    const url = 'http://127.0.0.1:' + (await restored.listen(0)) + '/api' + path + '/context';
    const headers = { Authorization: 'Bearer ' + restored.token, 'Content-Type': 'application/json' };
    const persisted = await (await fetch(url, { headers })).json();
    assert.deepEqual(persisted.settings, { ...settings, autoCompact: false });
    assert.equal(
      (await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ settings: null }) })).status,
      200,
    );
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
      const models = readProviderConfiguration(paths.home);
      const catalog = models.models;
      catalog.push(
        { ...catalog[0]!, id: 'smaller', name: 'Smaller model', contextWindow: 9000 },
        { ...catalog[0]!, id: 'summary', name: 'Summary model', contextWindow: 5500, maxTokens: 512 },
      );
      writeProviderConfiguration(paths.home, models);
    },
  );
  const ctx = app.runtime.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  const endpoint = '/sessions/' + session.id + '/context';
  const summaryModel = { provider: 'local-mock', id: 'summary' };
  assert.equal((await request(endpoint, 'PUT', { settings: { ...settings, summaryModel } })).status, 200);
  for (let index = 0; index < 3; index++)
    await sendRun(ctx, session.id, 'Document ' + index + '\n' + 'Prior context. '.repeat(750));
  t.after(
    ctx.on('runs/project-messages', (messages) => [
      {
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Projected instructions. '.repeat(300) }],
          timestamp: 0,
        },
      },
      ...messages,
    ]),
  );
  const model = { provider: 'local-mock', id: 'smaller' };
  await sendRun(ctx, session.id, 'Continue under the original constraints', undefined, { model });
  assert.equal(mock.requests.at(-1)?.model, model.id);
  assert.ok(mock.requests.filter((request) => request.model === summaryModel.id).length >= 2);
  const { body: state } = await request(endpoint);
  assert.equal(state.occupancy.window, 9000);
  assert.equal(state.occupancy.model.id, model.id);
  assert.ok(state.occupancy.total < state.occupancy.budget);
  assertPaired(ctx.harnessSessions.log(session.id), mock);
  for (const entry of modelAuditEntries(ctx.harnessSessions.log(session.id))) {
    if (entry.type !== 'model-request') continue;
    const measured = requestSnapshot(ctx.harnessSessions.log(session.id), entry.id).inputMeasurement;
    assert.ok(measured && totalTokens(measured) <= measured.budget);
  }
});

test('request recovery offloads historical images and preserves pending input and prepared parameters', async (t) => {
  const rejectedInputs = new Set<string>();
  const { app, request } = await fixture(
    t,
    ({ messages }) => {
      assert.ok(!summary(messages.at(-1)?.content), 'Automatic compaction is disabled');
      const text = messages.at(-1)?.content?.split('\n', 1)[0];
      if (text === 'Always overflow') return { overflow: 'context' };
      if ((text === 'image' || text === 'context') && !rejectedInputs.has(text)) {
        rejectedInputs.add(text);
        return { overflow: text };
      }
      return 'Done';
    },
    (paths) => {
      const models = readProviderConfiguration(paths.home);
      models.models[0]!.input.push('image');
      writeProviderConfiguration(paths.home, models);
    },
  );
  const ctx = app.runtime.ctx;
  let preparations = 0;
  t.after(
    ctx.on(
      'runs/prepare-request',
      (request) => ({
        ...request,
        maxTokens: 512,
        systemPrompt: request.systemPrompt + ` [prepared ${++preparations}]`,
      }),
      { prepend: true },
    ),
  );
  const attachment = {
    name: 'sample.png',
    mimeType: 'image/png',
    bytes: Buffer.from('iVBORw0KGgo=', 'base64'),
  };
  const part = await savedInput(ctx, [attachment]);
  const images = (messages: ReturnType<typeof modelMessages>) =>
    messages.flatMap((message) => message.content.filter((part) => part.type === 'image'));
  for (const overflow of ['image', 'context']) {
    const { body: session } = await request('/sessions', 'POST', {});
    const endpoint = '/sessions/' + session.id + '/context';
    assert.equal(
      (await request(endpoint, 'PUT', { settings: { ...settings, autoCompact: false } })).status,
      200,
    );
    for (const text of ['First image', 'Second image', overflow])
      await sendRun(ctx, session.id, text, undefined, { compose: () => [part] });
    const log = ctx.harnessSessions.log(session.id);
    const requests = modelAuditEntries(log).filter(({ type }) => type === 'model-request');
    assert.equal(requests.length, 4, overflow);
    const [, , rejectedEntry, repairedEntry] = requests;
    assert.ok(rejectedEntry && repairedEntry);
    const rejected = requestSnapshot(log, rejectedEntry.id);
    const repaired = requestSnapshot(log, repairedEntry.id);
    assert.equal(images(rejected.messages).length, 3, overflow);
    assert.equal(images(repaired.messages).length, 1, overflow);
    assert.equal(images(modelMessages(log)).length, 1, overflow);
    assert.deepEqual(repaired.messages.at(-1), rejected.messages.at(-1));
    assert.equal(rejected.maxTokens, 512);
    assert.equal(repaired.maxTokens, rejected.maxTokens);
    assert.equal(repaired.systemPrompt, rejected.systemPrompt);
    assert.ok(totalTokens(repaired.inputMeasurement!) < totalTokens(rejected.inputMeasurement!));
  }
  assert.equal(preparations, 6);
  const { body: plain } = await request('/sessions', 'POST', {});
  assert.equal(
    (
      await request('/sessions/' + plain.id + '/context', 'PUT', {
        settings: { ...settings, autoCompact: false },
      })
    ).status,
    200,
  );
  await assert.rejects(sendRun(ctx, plain.id, 'Always overflow'), /Automatic compaction is off/);
  const failed = ctx.harnessSessions.log(plain.id);
  assert.equal(modelMessages(failed).filter(({ role }) => role === 'user').length, 1);
  assert.equal(failed.entries().filter((entry) => modelRecord(entry)?.type === 'model-attempt').length, 1);
});

test('unloading Context Management during a manual checkpoint releases the lane and preserves the branch', async (t) => {
  let started = () => {};
  let release = () => {};
  const entered = new Promise<void>((resolve) => {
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
  const ctx = app.runtime.ctx;
  const { body: session } = await request('/sessions', 'POST', {});
  await sendRun(ctx, session.id, 'First analysis. '.repeat(150));
  await sendRun(ctx, session.id, 'Next request. '.repeat(100));
  const log = ctx.harnessSessions.log(session.id);
  const before = modelContext(log);
  const endpoint = '/sessions/' + session.id;
  const compact = () => request(endpoint + '/compact', 'POST');
  const running = compact();
  try {
    await Promise.race([
      entered,
      running.then((result) => assert.fail('Compaction ended before unload: ' + JSON.stringify(result))),
    ]);
    assert.equal((await compact()).status, 409);
    assert.equal(ctx.harnessConversation.currentRun(session.id), undefined);
    const disabled = await request('/settings', 'PATCH', {
      patches: [{ id: 'context-management', disabled: true }],
    });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    assert.deepEqual(await running, {
      status: 503,
      body: { code: 'unavailable', error: 'Compaction interrupted' },
    });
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
      const models = readProviderConfiguration(paths.home);
      const catalog = models.models;
      catalog.push({ ...catalog[0]!, id: summaryModel.id, name: 'Summary' });
      writeProviderConfiguration(paths.home, models);
    },
  );
  await app.runtime.configuration.update([
    { id: 'context-management', config: { autoCompact: false, summaryModel } },
    { id: 'model-audit', disabled: true },
  ]);
  const { body: session } = await request('/sessions', 'POST', {});
  const compact = () => request('/sessions/' + session.id + '/compact', 'POST');
  const small = await compact();
  assert.deepEqual(small, { status: 200, body: { outcome: 'unchanged' } });
  const log = app.runtime.ctx.harnessSessions.log(session.id);
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  const part = await savedInput(app.runtime.ctx, [
    { name: 'picture.png', mimeType: image.mimeType, bytes: Buffer.from(image.data, 'base64') },
  ]);
  const { original } = prepareInput('', [part]);
  log.append(
    historicalMessage({
      runId: 'historical-run',
      message: { role: 'user', content: [image], timestamp: 1 },
      presentation: original,
      origin: { source: 'user' },
    }),
  );
  for (let turn = 0; turn < 6; turn++)
    await sendRun(app.runtime.ctx, session.id, 'Turn ' + turn + ' ' + 'more context '.repeat(100));
  const before = conversationHistory(app.runtime.ctx, session.id).timeline.filter(isViewMessage);
  const stats = () => request('/sessions/' + session.id + '/context');
  const { body: beforeStats } = await stats();
  assert.equal(beforeStats.steps, 6);
  assert.deepEqual(beforeStats.usage, { input: 9120, cacheRead: 480, output: 120 });

  const compacted = await compact();
  assert.equal(compacted.status, 200, JSON.stringify(compacted.body));
  assert.equal(compacted.body.outcome, 'compacted');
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
  assert.match(JSON.stringify(mock.requests[0]), /Read-only attachments/);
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
  assert.deepEqual(conversationHistory(app.runtime.ctx, session.id).timeline.filter(isViewMessage), before);
  assert.ok(modelMessages(log).length < before.length);
  const projection = conversationHistory(app.runtime.ctx, session.id);
  assert.match(JSON.stringify(modelMessages(log)[0]), /Summary of earlier conversation/);
  const checkpoints = projection.timeline.filter(
    (entry) =>
      entry.type === 'record' && entry.plugin === 'context-management' && entry.kind === 'checkpoint',
  );
  assert.equal(checkpoints.length, 1);
  const [checkpoint] = checkpoints;
  assert.ok(checkpoint?.type === 'record');
  assert.equal(checkpoint.runId, undefined);
  assert.equal(checkpoint.content, 'Summary of earlier conversation:\n' + checkpointFixture);
  await sendRun(app.runtime.ctx, session.id, 'Continue');
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1)), /Read-only attachments/);
  assert.deepEqual((await request('/sessions/export', 'POST', { ids: [session.id] })).body.attachments, {
    [part.data[0]!.id]: image.data,
  });
});
