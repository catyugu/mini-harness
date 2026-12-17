import { scopeComposition } from '../support/profile.ts';
import { modelRecord } from '@mini-harness/conversation/model-requests';
import { modelContext, modelMessages } from '@mini-harness/conversation/model-context';
import { deliveredToolResult, toolExecution } from '@mini-harness/conversation';
import { modelAuditEntries, requestSnapshot } from '@mini-harness/model-audit';
import { conversationHistory, sendRun, seedInbox, toolRecords, readEventsUntil } from '../support/runs.ts';
import { isViewMessage } from '@mini-harness/conversation/message';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { defineTool } from '@mini-harness/tools';
import type { StreamEvent } from '@mini-harness/conversation/stream';

import { writePlugin } from '../support/plugin-fixture.ts';

test('prompt contributions coexist, override within a session tree and are removed with their plugins', async (t) => {
  const prompts = new Map<string, string>();
  const { app, paths, request } = await fixture(t, ({ messages }) => {
    const input = messages.at(-1);
    const system = messages.find(({ role }) => role === 'system');
    if (input?.role === 'user' && system) prompts.set(input.content, system.content);
    return 'Mock response';
  });
  writePlugin(
    paths.plugins,
    'app-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'workspace-status', order: 600, render: () => '[App status]' });
    ctx.harnessPrompt.register({ id: 'base', order: 0, render: () => '[Custom base]' });
    ctx.harnessPrompt.register({ id: 'plan', order: 500, render: async ({ tools }) => tools.some(({ name }) => name === 'load_skill') ? '[Plan]' : undefined });
  };
`,
  );
  writePlugin(
    paths.plugins,
    'more-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'extra', order: 550, render: () => '[Extra]' });
  };
`,
  );
  writePlugin(
    paths.plugins,
    'child-prompt',
    `
export const inject = ["harnessPrompt"];
export const apply = (ctx) => {
    ctx.harnessPrompt.register({ id: 'workspace-status', order: 600, render: () => '[Child status]' });
  };
`,
  );
  const parent = await app.runtime.ctx.harnessSessions.create();
  const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
  const sibling = await app.runtime.ctx.harnessSessions.create();
  async function prompt(id: string) {
    const input = 'Inspect prompt for ' + id;
    await sendRun(app.runtime.ctx, id, input);
    return expectPresent(prompts.get(input), 'system message');
  }
  const configured = await request('/settings', 'PATCH', {
    patches: [
      { insert: [{ id: 'app-prompt', name: '../../plugins/app-prompt/plugin.js', disabled: false }] },
      { insert: [{ id: 'more-prompt', name: '../../plugins/more-prompt/plugin.js', disabled: false }] },
      scopeComposition({
        ['session:' + parent.id]: {
          config: [{ id: 'child-prompt', name: '../../plugins/child-prompt/plugin.js', disabled: false }],
        },
      }),
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const contributions = (text: string) =>
    text.split('\n').filter((line) => /^\[(Plan|Extra|Child status|App status)\]$/.test(line));
  assert.deepEqual(contributions(await prompt(child.id)), ['[Plan]', '[Extra]', '[Child status]']);
  const siblingPrompt = await prompt(sibling.id);
  assert.deepEqual(contributions(siblingPrompt), ['[Plan]', '[Extra]', '[App status]']);
  assert.match(siblingPrompt, /^\[Custom base\]/);
  assert.doesNotMatch(siblingPrompt, /You are mini-harness/);
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          { id: 'more-prompt', disabled: true },
          scopeComposition({ ['session:' + parent.id]: null }),
        ],
      })
    ).status,
    200,
  );
  assert.deepEqual(contributions(await prompt(child.id)), ['[Plan]', '[App status]']);
});

test('input contributions run at delivery in stable order and keep the submitted text', async (t) => {
  const { app, paths, mock, request } = await fixture(t, ({ messages }) => {
    const text = messages.at(-1)?.content;
    appendFileSync(join(paths.home, 'inputs.log'), 'model ' + text + '\n');
    return 'Done';
  });
  const trace = join(paths.home, 'inputs.log');
  writePlugin(
    paths.plugins,
    'input-z',
    `
import { appendFileSync } from 'node:fs';
export const provide = ['inputTransform'];
export const apply = (ctx) => {
      ctx.provide('inputTransform', true);
      ctx.on("runs/prepare-input", (content, { original }) => {
        appendFileSync(${JSON.stringify(trace)}, 'prepare ' + original.userText + '\\n');
        if (original.userText === 'Blocked') throw new Error('fixture input denied');
        return [...content, { type: 'text', text: '[z]' }];
      });
    };
`,
  );
  writePlugin(
    paths.plugins,
    'input-a',
    `
export const inject = ['inputTransform'];
export const apply = (ctx) => {
      ctx.on("runs/prepare-input", (content) => [...content, { type: 'text', text: '[a]' }]);
    };
`,
  );
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          { insert: [{ id: 'input-z', name: '../../plugins/input-z/plugin.js', disabled: false }] },
          { insert: [{ id: 'input-a', name: '../../plugins/input-a/plugin.js', disabled: false }] },
        ],
      })
    ).status,
    200,
  );
  const { ctx } = app.runtime;
  const registry = ctx.harnessSessions;
  const session = await registry.create();
  const log = registry.log(session.id);
  seedInbox(log, { id: 'blocked', mode: 'queue', text: 'Blocked' });
  seedInbox(log, { id: 'recovered', mode: 'queue', text: 'Recovered' });
  await sendRun(ctx, session.id, 'Manual', undefined, { mode: 'queue' });
  await ctx.harnessConversation.currentRun(session.id)?.result;
  assert.deepEqual(readFileSync(trace, 'utf8').trimEnd().split('\n'), [
    'prepare Blocked',
    'prepare Recovered',
    'model Recovered[z][a]',
    'prepare Manual',
    'model Manual[z][a]',
  ]);
  assert.ok(ctx.harnessConversation.snapshot(session.id).inputs.every(({ state }) => state === 'failed'));
  assert.match(
    expectPresent(
      ctx.harnessConversation
        .snapshot(session.id)
        .inputs.filter((entry) => entry.state === 'failed')
        .find((entry) => entry.id === 'blocked'),
      'rejected queue item',
    ).reason,
    /fixture input denied/,
  );
  const messages = conversationHistory(app.runtime.ctx, session.id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
  assert.deepEqual(
    messages.map(({ text }) => text),
    ['Recovered', 'Manual'],
  );

  ctx.harnessConversation.revise(session.id, {
    sourceEntryId: expectPresent(messages.at(-1)?.id, 'edited message'),
    expectedLeafId: conversationHistory(app.runtime.ctx, session.id).leafId,
    message: 'Edited',
  });
  await ctx.harnessConversation.currentRun(session.id)?.result;
  assert.match(readFileSync(trace, 'utf8'), /prepare Edited\nmodel Edited\[z\]\[a\]\n$/);
  const before = mock.requests.length;
  await assert.rejects(sendRun(ctx, session.id, 'Blocked'), /fixture input denied/);
  assert.equal(mock.requests.length, before);
  assert.doesNotMatch(
    JSON.stringify(conversationHistory(app.runtime.ctx, session.id).timeline.filter(isViewMessage)),
    /Blocked|lost|Manual/,
  );
});

test('an application plugin registers an LLM adapter and composes execution hooks without rewriting history', async (t) => {
  const { app, paths, request, mock, base, headers } = await fixture(t);
  writePlugin(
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
  writePlugin(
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
  const configured = await request('/settings', 'PATCH', {
    patches: [
      { insert: [{ id: 'transport', name: '../../plugins/transport/plugin.js', disabled: false }] },
      { insert: [{ id: 'pipeline', name: '../../plugins/pipeline/plugin.js', disabled: false }] },
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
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
  const removed = await request('/settings', 'PATCH', {
    patches: [
      { id: 'transport', disabled: true },
      { id: 'pipeline', disabled: true },
    ],
  });
  assert.equal(removed.status, 200);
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

test('foreground tool records preserve replay and detail boundaries when presentation unloads', async (t) => {
  const { app, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Done' : { tool: 'preview', args: { query: 'example' } },
  );
  const ctx = app.runtime.ctx;
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  t.after(
    ctx.harnessTools.register(
      defineTool({
        name: 'preview',
        access: 'always',
        description: 'Return synthetic preview metadata',
        parameters: { type: 'object' },
        async execute(_args, { update }) {
          update({
            content: [{ type: 'text', text: 'Progress' }],
          });
          await hold;
          update({ content: [{ type: 'text', text: 'Progress after unload' }] });
          return {
            state: 'finished',
            content: [{ type: 'text', text: 'Result' }],
            details: { count: 1 },
          };
        },
      }),
    ),
  );
  const { id } = await ctx.harnessSessions.create();
  const events: StreamEvent[] = [];
  const work = sendRun(ctx, id, 'Preview a result', (event) => events.push(event));
  try {
    await waitUntil(
      () => ctx.harnessConversation.snapshot(id).records,
      (records) => records.some(({ content }) => JSON.stringify(content).includes('Progress')),
    );
    const active = (await request('/sessions/' + id + '/history')).body;
    assert.equal(active.records.length, 1);
    assert.match(JSON.stringify(active.records[0]), /Progress/);
    await app.runtime.configuration.update([{ id: 'tool-presentation', disabled: true }]);
    t.after(
      ctx.on('tool-presentation/content', ({ content }) => {
        Reflect.set(content, 'length', 0);
        throw new Error('Broken presentation hook');
      }),
    );
    finish();
    assert.equal(await work, 'Done');
    const { status, body: saved } = await request('/sessions/' + id + '/history');
    assert.equal(status, 200);
    assert.deepEqual(toolRecords(saved.timeline), []);
    await app.runtime.configuration.update([{ id: 'tool-presentation', disabled: false }]);
    const [result] = toolRecords(ctx.harnessConversation.history(id).timeline);
    assert.ok(result);
    assert.equal(result.id, active.records[0]?.id);
    assert.deepEqual(result.content.arguments, { query: 'example' });
    assert.deepEqual(result.content.details, { count: 1 });
    assert.deepEqual(result.content.content, [{ type: 'text', text: 'Result' }]);
    assert.deepEqual(
      events.flatMap((event) => (event.type === 'branch' ? toolRecords(event.entries) : [])),
      [],
    );
    assert.deepEqual(saved.records, []);
    assert.doesNotMatch(JSON.stringify(events), /Progress after unload/);
  } finally {
    finish();
    await work.catch(() => {});
  }
});

test('a failed model-visible transform preserves the execution and never sends the raw result', async (t) => {
  const { app, paths, mock, request } = await fixture(t, () => ({ tool: 'sensitive', args: {} }));
  writePlugin(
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
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          { insert: [{ id: 'redaction', name: '../../plugins/redaction/plugin.js', disabled: false }] },
        ],
      })
    ).status,
    200,
  );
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
    JSON.stringify({ events, projection: conversationHistory(app.runtime.ctx, session.id) }),
    /private (value|progress)/,
  );
  assert.match(
    JSON.stringify([
      modelMessages(log).at(-1),
      toolRecords(conversationHistory(app.runtime.ctx, session.id).timeline).map(({ content }) => content),
    ]),
    /"role":"toolResult".*transformation failed.*"state":"pending".*transformation failed/,
  );
});

test('an invalid transformed request fails before the provider is invoked', async (t) => {
  const { app, paths, mock, request } = await fixture(t);
  writePlugin(
    paths.plugins,
    'invalid-request',
    `
export const apply = (ctx) => {
    ctx.on("runs/project-messages", () => [{ message: { role: 'toolResult', toolCallId: 'missing',
      toolName: 'example', timestamp: Date.now(), state: 'finished', content: [] } }]);
  };
`,
  );
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          {
            insert: [
              { id: 'invalid-request', name: '../../plugins/invalid-request/plugin.js', disabled: false },
            ],
          },
        ],
      })
    ).status,
    200,
  );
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
  let entered: () => void = () => {
    throw new Error('Not started');
  };
  let cancelled: () => void = () => {
    throw new Error('Not started');
  };
  let release: () => void = () => {
    throw new Error('Not started');
  };
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const aborted = new Promise<void>((resolve) => {
    cancelled = resolve;
  });
  const state = { entered, cancelled, hold, cleaned: false };
  const shared = globalThis as typeof globalThis & Record<symbol, typeof state>;
  shared[key] = state;
  t.after(() => {
    release();
    delete shared[key];
  });
  writePlugin(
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
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          {
            insert: [
              { id: 'slow-transform', name: '../../plugins/slow-transform/plugin.js', disabled: false },
            ],
          },
        ],
      })
    ).status,
    200,
  );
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

test('Web runs with an independent model contribution and no Pi model store', async (t) => {
  const { app, paths, request } = await fixture(t);
  writePlugin(
    paths.plugins,
    'independent-model',
    `
export const inject = ['harnessModels'];
export function apply(ctx) {
  const resolve = (choice) => choice.provider === 'local-fixture'
    ? { provider: 'local-fixture', id: choice.id }
    : undefined;
  ctx.harnessModels.register({
    list: () => [{ provider: 'local-fixture', id: 'one', name: 'One', configured: true, thinkingLevels: [], input: ['text'] }],
    resolve: (choice) => {
      const model = resolve(choice);
      return model && { model, capabilities: { ...model, name: model.id, input: ['text'], contextWindow: 32000, maxTokens: 1024, thinkingLevels: [] } };
    },
  }, {
    async *stream() {
      yield { type: 'done', message: { role: 'assistant', content: [{ type: 'text', text: 'Independent response' }], timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
}
`,
  );
  const configured = await request('/settings', 'PATCH', {
    patches: [
      { id: 'pi', disabled: true },
      { id: 'recent-model', disabled: true },
      {
        insert: [
          { id: 'core:fixture-model', name: '../../plugins/independent-model/plugin.js', disabled: false },
        ],
      },
    ],
  });
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  assert.equal(app.runtime.ctx.get('harnessProviderAdministration'), undefined);
  const models = await request('/models');
  assert.equal(models.status, 200);
  assert.equal(Object.hasOwn(models.body, 'providers'), false);
  assert.equal(Object.hasOwn(models.body, 'protocols'), false);
  assert.equal((await request('/providers')).status, 404);
  assert.equal((await request('/providers', 'PUT', { id: 'missing' })).status, 404);
  assert.ok(models.body.models.some((model: { provider: string }) => model.provider === 'local-fixture'));
  const session = await app.runtime.ctx.harnessSessions.create({ workspaceId: null });
  assert.equal(
    await sendRun(app.runtime.ctx, session.id, 'Use a dynamic model', undefined, {
      model: { provider: 'local-fixture', id: 'dynamic' },
    }),
    'Independent response',
  );
});

test('model contributions select matching capabilities and transport, and reject equal-ranked conflicts', async (t) => {
  const { app, paths, request } = await fixture(t);
  const model = app.runtime.ctx.harnessModelPreference.recent();
  assert.ok(model);
  const ctx = app.runtime.ctx;
  let catalogChanges = 0;
  t.after(
    ctx.on('models/catalog-changed', () => {
      catalogChanges++;
    }),
  );
  const plugin = (name: string, priority: number, input: string[]) =>
    writePlugin(
      paths.plugins,
      name,
      `
export const inject = ['harnessModels'];
export function apply(ctx) {
  const model = ${JSON.stringify(model)};
  const input = ${JSON.stringify(input)};
  const resolve = (choice) => choice.provider === model.provider && choice.id === model.id ? model : undefined;
  ctx.harnessModels.register({
    list: () => [{ ...model, name: ${JSON.stringify(name)}, configured: true, input, thinkingLevels: [] }],
    resolve: (choice) => resolve(choice) && { model, capabilities: { id: model.id, name: ${JSON.stringify(name)}, input, contextWindow: 64000, maxTokens: 4096, thinkingLevels: [] } },
  }, {
    async *stream() {
      yield { type: 'done', message: { role: 'assistant', content: [{ type: 'text', text: ${JSON.stringify(name)} }], timestamp: Date.now(), stopReason: 'stop' } };
    },
  }, ${priority});
}
`,
    );
  plugin('model-low', 0, ['text']);
  plugin('model-high', 1, ['text', 'image']);
  plugin('model-tie', 1, ['text']);
  const toggle = async (name: string, disabled: boolean) => {
    const response = await request('/settings', 'PATCH', {
      patches: [
        disabled
          ? { id: name, disabled }
          : { insert: [{ id: name, name: '../../plugins/' + name + '/plugin.js' }] },
      ],
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  };
  const list = () =>
    ctx.harnessModels.list().filter(({ provider, id }) => provider === model.provider && id === model.id);
  const session = await ctx.harnessSessions.create();
  await toggle('model-low', false);
  assert.equal(catalogChanges, 1);
  assert.equal(list()[0]?.name, 'model-low');
  const binding = ctx.harnessModels.resolve(model);
  assert.ok(binding);
  assert.deepEqual(binding.capabilities.input, ['text']);
  const invalid = {
    model,
    messages: [],
    systemPrompt: '',
    signal: new AbortController().signal,
    thinkingLevel: 'off' as const,
  };
  await assert.rejects(binding.countInputTokens(invalid), /does not support/);
  await assert.rejects(
    binding.stream(invalid, () => assert.fail()),
    /does not support/,
  );
  assert.equal(await sendRun(ctx, session.id, 'Low priority', undefined, { model }), 'model-low');
  await toggle('model-high', false);
  assert.equal(list()[0]?.name, 'model-high');
  assert.deepEqual(ctx.harnessModels.resolve(model)?.capabilities.input, ['text', 'image']);
  assert.equal(await sendRun(ctx, session.id, 'High priority', undefined, { model }), 'model-high');
  await toggle('model-tie', false);
  assert.deepEqual(list(), []);
  assert.equal(ctx.harnessModels.resolve(model), undefined);
  await assert.rejects(
    sendRun(ctx, session.id, 'Ambiguous model', undefined, { model }),
    /Unknown model|Configure a model/,
  );
  await toggle('model-tie', true);
  assert.equal(list()[0]?.name, 'model-high');
  await toggle('model-high', true);
  assert.equal(list()[0]?.name, 'model-low');
  await toggle('model-low', true);
  assert.equal(await sendRun(ctx, session.id, 'Restore Pi', undefined, { model }), 'Mock response');
  const adapter = {
    accepts: (choice: typeof model) => choice.provider === model.provider,
    async *stream() {
      assert.fail('Ambiguous adapter must not stream');
    },
  };
  const first = ctx.harnessModels.registerOverride(adapter);
  const second = ctx.harnessModels.registerOverride(adapter);
  try {
    assert.equal(ctx.harnessModels.resolve(model), undefined);
    assert.deepEqual(ctx.harnessModelPreference.recent(), model);
    assert.equal((await request('/models')).body.recent, null);
  } finally {
    second();
    first();
  }
  assert.deepEqual(ctx.harnessModels.resolve(model)?.model, model);
  const before = catalogChanges;
  await ctx.parallel('models/source-changed', 'auth');
  assert.equal(catalogChanges, before);

  const metadata = ctx.harnessModels.resolve(model)!.capabilities;
  const entries = list();
  const dispose = ctx.harnessModels.register(
    {
      list: () => entries,
      resolve: (choice) =>
        choice.provider === model.provider ? { model, capabilities: metadata } : undefined,
    },
    adapter,
    10,
  );
  // Direct paired registration and release each publish once.
  assert.equal(catalogChanges, before + 1);
  dispose();
  assert.equal(catalogChanges, before + 2);

  // A plugin cannot edit its owning Profile during candidate activation.
  writePlugin(
    paths.plugins,
    'reject-model-update',
    `
export const inject = ['harnessProviderAdministration'];
export async function apply(ctx) {
  const provider = ctx.harnessProviderAdministration.providers().find(({ id }) => id === 'local-mock');
  await ctx.harnessProviderAdministration.removeProvider(provider);
  throw new Error('Rejected graph');
}
`,
  );
  const rejected = await request('/settings', 'PATCH', {
    patches: [
      {
        insert: [
          { id: 'reject-model-update', name: '../../plugins/reject-model-update/plugin.js', disabled: false },
        ],
      },
    ],
  });
  assert.equal(rejected.status, 409);
  assert.match(
    JSON.stringify(rejected.body),
    /cannot (?:wait for its own Profile update|change the Profile during setup or cleanup)/,
  );
  assert.deepEqual(ctx.harnessModels.resolve(model)?.model, model);
});

test(
  'unloading a streaming adapter closes the iterator before its resources',
  { timeout: 5000 },
  async (t) => {
    const { app } = await fixture(t);
    const ctx = app.runtime.ctx;
    let enterCleanup!: () => void;
    let releaseCleanup!: () => void;
    const cleaning = new Promise<void>((resolve) => {
      enterCleanup = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    let released = false;
    const model = { provider: 'stream-lifetime', id: 'test' };
    const fiber = ctx.inject(['harnessModels'], (plugin) => {
      plugin.effect(() => () => {
        released = true;
      });
      plugin.harnessModels.register(
        {
          list: () => [{ ...model, name: model.id, configured: true, thinkingLevels: [], input: ['text'] }],
          resolve: (choice) =>
            choice.provider === model.provider && choice.id === model.id
              ? {
                  model,
                  capabilities: {
                    id: model.id,
                    name: model.id,
                    input: ['text'],
                    contextWindow: 8192,
                    maxTokens: 1024,
                    thinkingLevels: [],
                  },
                }
              : undefined,
        },
        {
          async *stream({ signal }) {
            try {
              yield { type: 'text-delta', text: 'partial' };
              signal.throwIfAborted();
              await new Promise<void>((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
              });
            } finally {
              enterCleanup();
              await hold;
            }
          },
        },
      );
    });
    await fiber;
    let received!: (event: unknown) => void;
    const firstEvent = new Promise<unknown>((resolve) => {
      received = resolve;
    });
    const binding = ctx.harnessModels.resolve(model);
    assert.ok(binding);
    const settled = assert.rejects(
      binding.stream(
        { model, messages: [], systemPrompt: '', signal: new AbortController().signal },
        received,
      ),
      { name: 'AbortError' },
    );
    assert.deepEqual(await firstEvent, { type: 'text-delta', text: 'partial' });
    const unloading = fiber.dispose();
    try {
      await cleaning;
      assert.equal(released, false);
    } finally {
      releaseCleanup();
    }
    await unloading;
    assert.equal(released, true);
    await settled;
  },
);
