import {
  sendRun,
  toolRecords,
  readEventsUntil,
  expectPresent,
  fixture,
  writePlugin,
} from '@mini-harness/test-support';
import { modelRecord } from '@mini-harness/model-journal';
import { modelContext, modelMessages } from '@mini-harness/model-context';
import { deliveredToolResult, toolExecution } from '@mini-harness/tool-journal';
import { modelAuditEntries, requestSnapshot } from '@mini-harness/model-audit';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { StreamEvent } from '@mini-harness/conversation-stream';

test('an application plugin registers an LLM adapter and composes execution hooks without rewriting history', async (t) => {
  const { app, paths, request, mock, base, headers } = await fixture(t);
  const transportEntry = writePlugin(
    paths.plugins,
    'transport',
    `
export const inject = ["harnessModels"];
export const apply = (ctx) => {
    let attempts = 0;
    const modelCatalog = ctx.harnessModels;
    ctx.harnessModels.registerOverride({
    accepts: (choice) => choice.provider === 'local-mock',
    async *stream(request) {
      if (!modelCatalog.resolve(request.model)) throw new Error('missing catalog');
      const terminal = (content, stopReason = 'stop') => ({ type: 'done', message: { role: 'assistant', timestamp: Date.now(), content, stopReason } });
      if (++attempts === 1) throw new Error('transient transport failure');
      if (attempts === 2) {
        if (!request.systemPrompt.endsWith('[first][second]') || request.messages.at(-1).content[0]?.text !== 'Temporary context')
          throw new Error('waterfall did not compose');
        yield terminal([
          { type: 'toolCall', id: 'denied', name: 'check', arguments: { mode: 'denied' } },
          { type: 'toolCall', id: 'allowed', name: 'check', arguments: { mode: 'allowed' } }
        ], 'toolUse');
      } else {
        const tools = request.messages.filter(({ role }) => role === 'toolResult');
        if (tools.length !== 2 || tools[0].state === 'finished' || tools[1].content[0].text !== 'Value transformed')
          throw new Error('tool policy or result waterfall failed');
        yield terminal([{ type: 'text', text: 'Alternate response' }]);
      }
    } });
  };
`,
  );
  const pipelineEntry = writePlugin(
    paths.plugins,
    'pipeline',
    `
export const inject = ["harnessTools"];
export const apply = (ctx) => {
    ctx.on("runs/prepare-request", (request) => ({ ...request, systemPrompt: request.systemPrompt + '[second]', inputMeasurement: undefined }));
    ctx.on("runs/prepare-request", (request, { turn }) => turn === 1 ? ({
      ...request, systemPrompt: request.systemPrompt + '[first]', inputMeasurement: undefined
    }) : undefined, { prepend: true });
    ctx.on("runs/project-messages", (messages, { turn }) => turn === 1 ? [
      ...messages, { message: { role: 'user', content: [{ type: 'text', text: 'Temporary context' }], timestamp: Date.now() } }
    ] : undefined);
    ctx.on("models/retry", ({ error, attempt }) => error === 'transient transport failure' && attempt === 1 ? 0 : undefined);
    ctx.harnessTools.register({ name: 'check', access: 'always', description: 'Check mode', parameters: { type: 'object' },
      async execute({ mode }) {
        if (mode !== 'allowed') throw new Error('denied input');
        return { state: 'finished', content: [{ type: 'text', text: 'Value' }] };
      }
    });
    ctx.on("runs/tool-result", (content, { tool }) => tool === 'check'
      ? [{ type: 'text', text: content[0].text + ' transformed' }] : undefined);
    ctx.on("tool-presentation/content", ({ content, tool }) =>
      tool === 'check' && content[0]?.text === 'Value transformed'
        ? [{ type: 'text', text: 'Display value' }] : undefined);
  };
`,
  );
  const { harnessModels: models, harnessProviderAdministration: adapter } = app.runtime.ctx;
  await request.configure([
    { insert: [{ ...transportEntry, disabled: false }] },
    { insert: [{ ...pipelineEntry, disabled: false }] },
  ]);
  assert.deepEqual(app.runtime.ctx.harnessModels.list(), models.list());
  assert.equal(app.runtime.ctx.harnessProviderAdministration, adapter);
  const session = await app.runtime.ctx.harnessSessions.create();
  assert.equal(await sendRun(app.runtime.ctx, session.id, 'Use the alternate LLM'), 'Alternate response');
  const log = modelContext(app.runtime.ctx.harnessSessions.log(session.id));
  assert.equal(log.entries.map(({ message }) => message).filter(({ role }) => role === 'user').length, 1);
  const sessionLog = app.runtime.ctx.harnessSessions.log(session.id);
  const visible = await request('/sessions/' + session.id + '/history');
  assert.match(JSON.stringify(visible.body.timeline), /Display value/);
  assert.doesNotMatch(JSON.stringify(log), /Display value/);
  const replay = await fetch(base + '/api/sessions/' + session.id + '/events', { headers });
  assert.match(
    JSON.stringify(await readEventsUntil(replay, (event) => event.type === 'snapshot')),
    /Display value/,
  );
  const requests = modelAuditEntries(sessionLog).filter((entry) => entry.type === 'model-request');
  assert.equal(requests.length, 2);
  const [first, second] = requests;
  assert.ok(first && second);
  assert.match(first.request.systemPrompt, /\[first\]\[second\]$/);
  const attempts = sessionLog
    .entries()
    .map(modelRecord)
    .filter((entry) => entry?.type === 'model-attempt');
  assert.deepEqual(
    attempts.map(({ requestId }) => requestId),
    [first.id, first.id, second.id],
  );
  assert.deepEqual(
    expectPresent(requestSnapshot(sessionLog, first.id).messages.at(-1), 'model input message').content,
    [{ type: 'text', text: 'Temporary context' }],
  );
  assert.deepEqual(
    log.entries
      .map(({ message }) => message)
      .filter((message) => message.role === 'toolResult')
      .map(({ toolCallId, state }) => [toolCallId, state]),
    [
      ['denied', 'error'],
      ['allowed', 'finished'],
    ],
  );
  assert.equal(mock.requests.length, 0);
  const accepted = sessionLog.entries().find((entry) => {
    const delivery = deliveredToolResult(sessionLog, entry);
    return delivery && delivery.executionId !== entry.id;
  });
  const delivery = deliveredToolResult(sessionLog, accepted);
  const execution = delivery && sessionLog.entry(delivery.executionId);
  assert.ok(execution && accepted);
  assert.equal(delivery?.executionId, execution.id);
  assert.ok(JSON.stringify(accepted).length < JSON.stringify(execution).length);
  const projectionEvents: StreamEvent[] = [];
  const baseline = app.runtime.ctx.harnessConversation.snapshot(session.id);
  const detachProjection = app.runtime.ctx.harnessConversation.watch(
    session.id,
    baseline.sequence,
    baseline.epoch,
    (event) => projectionEvents.push(event),
  );
  t.after(detachProjection);
  await request.configure([
    { id: 'transport', disabled: true },
    { id: 'pipeline', disabled: true },
  ]);
  const reset = projectionEvents.find((event) => event.type === 'snapshot');
  assert.ok(reset?.type === 'snapshot');
  assert.match(JSON.stringify(reset.timeline), /Value transformed/);
  assert.doesNotMatch(JSON.stringify(reset.timeline), /Display value/);
  assert.doesNotMatch(
    JSON.stringify(app.runtime.ctx.harnessConversation.history(session.id)),
    /Display value/,
  );
  detachProjection();
  assert.equal(await sendRun(app.runtime.ctx, session.id, 'Restore the built-in LLM'), 'Mock response');
});

test('a failed model-visible transform preserves the execution and never sends the raw result', async (t) => {
  const { app, paths, mock, request } = await fixture(t, () => ({ tool: 'sensitive', args: {} }));
  const redactionEntry = writePlugin(
    paths.plugins,
    'redaction',
    `
export const inject = ["harnessTools"];
export const apply = (ctx) => {
    ctx.harnessTools.register({ name: 'sensitive', access: 'always', description: 'Read value', parameters: { type: 'object' },
      async execute(_args, { update }) {
        update({ content: [{ type: 'text', text: 'private progress' }] });
        return { state: 'finished', content: [{ type: 'text', text: 'private value' }] };
      }
    });
    ctx.on("runs/tool-result", (content, { tool }) => {
      if (tool === 'sensitive') throw new Error('broken redactor');
      return content;
    });
  };
`,
  );
  await request.configure([{ insert: [{ ...redactionEntry, disabled: false }] }]);
  const session = await app.runtime.ctx.harnessSessions.create();
  const events: unknown[] = [];
  await assert.rejects(
    sendRun(app.runtime.ctx, session.id, 'Use the tool', (event) => events.push(event)),
    /Could not transform/,
  );
  const log = app.runtime.ctx.harnessSessions.log(session.id);
  assert.equal(mock.requests.length, 1);
  assert.equal(log.entries().filter((entry) => toolExecution(entry) !== undefined).length, 1);
  assert.match(JSON.stringify(log.entries().map(toolExecution).find(Boolean)), /private value/);
  assert.doesNotMatch(
    JSON.stringify({ events, projection: app.runtime.ctx.harnessConversation.history(session.id) }),
    /private (value|progress)/,
  );
  assert.match(
    JSON.stringify([
      modelMessages(log).at(-1),
      toolRecords(app.runtime.ctx.harnessConversation.history(session.id).timeline).map(
        ({ content }) => content,
      ),
    ]),
    /"role":"toolResult".*transformation failed.*"state":"pending".*transformation failed/,
  );
});

test('an invalid transformed request fails before the provider is invoked', async (t) => {
  const { app, paths, mock, request } = await fixture(t);
  const invalidRequestEntry = writePlugin(
    paths.plugins,
    'invalid-request',
    `
export const apply = (ctx) => {
    ctx.on("runs/project-messages", () => [{ message: { role: 'toolResult', toolCallId: 'missing',
      toolName: 'example', timestamp: Date.now(), state: 'finished', content: [] } }]);
  };
`,
  );
  await request.configure([
    {
      insert: [{ ...invalidRequestEntry, disabled: false }],
    },
  ]);
  const session = await app.runtime.ctx.harnessSessions.create();
  await assert.rejects(
    sendRun(app.runtime.ctx, session.id, 'Use this request'),
    /Unmatched model request tool result/,
  );
  assert.equal(mock.requests.length, 0);
  assert.equal(
    modelAuditEntries(app.runtime.ctx.harnessSessions.log(session.id)).some(
      (entry) => entry.type === 'model-request',
    ),
    false,
  );
});

test('unloading a request hook signals cancellation and waits for cleanup', { timeout: 5000 }, async (t) => {
  const { app, paths, request } = await fixture(t);
  const key = Symbol.for('mini-harness-test-hook-drain');

  const { promise: started, resolve: entered } = Promise.withResolvers<void>();
  const { promise: hold, resolve: release } = Promise.withResolvers<void>();
  const { promise: aborted, resolve: cancelled } = Promise.withResolvers<void>();
  const state = { entered, cancelled, hold, cleaned: false };
  const shared = globalThis as typeof globalThis & Record<symbol, typeof state>;
  shared[key] = state;
  t.after(() => {
    release();
    delete shared[key];
  });
  const slowTransformEntry = writePlugin(
    paths.plugins,
    'slow-transform',
    `
export const apply = (ctx) => {
    const state = globalThis[Symbol.for('mini-harness-test-hook-drain')];
    ctx.on("runs/project-messages", async (_messages, { signal }) => {
      signal.addEventListener('abort', state.cancelled, { once: true });
      state.entered();
      await state.hold;
    });
    ctx.effect(() => () => { state.cleaned = true; });
  };
`,
  );
  await request.configure([
    {
      insert: [{ ...slowTransformEntry, disabled: false }],
    },
  ]);
  const session = await app.runtime.ctx.harnessSessions.create();
  const run = assert.rejects(
    sendRun(app.runtime.ctx, session.id, 'Unload the active hook'),
    /slow-transform could not prepare transformed data/,
  );
  await started;
  const updating = request('/settings', 'PATCH', { patches: [{ id: 'slow-transform', disabled: true }] });
  try {
    await aborted;
    assert.equal(state.cleaned, false);
  } finally {
    release();
  }
  assert.equal((await updating).status, 200);
  await run;
  assert.equal(state.cleaned, true);
});
