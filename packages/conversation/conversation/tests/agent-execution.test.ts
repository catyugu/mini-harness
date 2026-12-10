import { messageRecord, transcriptMessage } from '../src/transcript.ts';
import { prepareInput } from '@mini-harness/input/prepare';
import { createTimelineProjection } from '../src/history.ts';
import { modelMessages } from '../src/model-context.ts';
import { modelAuditEntries, requestSnapshot } from '@mini-harness/model-audit/api';
import { modelRecord } from '../src/model-requests.ts';
import { isViewMessage } from '../src/shared/message.ts';
import type { ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { expectPresent } from '../../../../test/support/required.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Type } from 'typebox';
import { randomUUID } from 'node:crypto';
import { Inbox, inboxRecord, inboxProjection, type InboxItem } from '../src/inbox.ts';
import { postEvent } from '../src/session-events.ts';
import { withExecutionInput } from '../src/execution-input.ts';
import type { Attachment } from '@mini-harness/input/message';
import { recordPublisher, type RunStreamEvent } from '../src/shared/stream.ts';
import { executeSession } from '../src/session-run.ts';
import { executeTools, type ToolExecutor, type ToolProtocol } from '@mini-harness/tools/execution';
import type { SessionChange, Sessions } from '@mini-harness/sessions/records';
import { startTestProfile } from '../../../../test/support/profile.ts';
import { defineTool } from '@mini-harness/tools/api';
import type { LlmAdapter, NativeAssistantMessage, ToolCallPart } from '@mini-harness/llm/api';
import { createFixturePaths } from '../../../../test/support/mock-provider.ts';

const model = { provider: 'fixture', id: 'native' };
const answer = (text = 'Done'): NativeAssistantMessage => ({
  role: 'assistant',
  timestamp: Date.now(),
  provider: model.provider,
  model: model.id,
  content: [{ type: 'text', text }],
  stopReason: 'stop',
});
const call = (id: string, name: string, args: Record<string, unknown> = {}): ToolCallPart => ({
  type: 'toolCall',
  id,
  name,
  arguments: args,
});
const toolsAnswer = (...calls: ToolCallPart[]): NativeAssistantMessage => ({
  ...answer(),
  content: calls,
  stopReason: 'toolUse',
});

async function fixture(
  t: TestContext,
  llm: Pick<LlmAdapter, 'stream'>,
  retryModel?: () => Promise<number>,
  thinkingLevels: (id: string) => ThinkingLevel[] | undefined = () => undefined,
  protocol?: ToolProtocol,
  executor: ToolExecutor = executeTools,
) {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const app = await startTestProfile(paths, 'execution', [
    { id: 'profile-scopes', name: 'mini-harness/plugins/profile-scopes' },
    { id: 'workspaces', name: 'mini-harness/plugins/workspaces' },
    { id: 'session-fs', name: 'mini-harness/plugins/session-fs' },
    { id: 'sessions', name: 'mini-harness/plugins/sessions' },
    { id: 'tasks', name: 'mini-harness/plugins/tasks' },
    { id: 'tools', name: 'mini-harness/plugins/tools' },
    { id: 'tool-policy', name: 'mini-harness/plugins/tool-policy' },
    { id: 'llm', name: 'mini-harness/plugins/llm' },
    { id: 'model-selection', name: 'mini-harness/plugins/model-selection' },
    { id: 'model-audit', name: 'mini-harness/plugins/model-audit' },
    { id: 'agent', name: 'mini-harness/plugins/agent', config: { maxTurns: 8 } },
  ]);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const ctx = app.ctx.isolate('harnessModels');
  const { harnessSessions: sessions, harnessTools: tools, harnessTasks: runtime } = ctx;
  ctx.provide('harnessModels', {
    list: () => [],
    register: () => () => {},
    registerOverride: () => () => {},
    available: async () => [],
    resolve: (choice) => ({
      model: { provider: choice.provider, id: choice.id ?? model.id },
      capabilities: {
        id: model.id,
        name: 'Fixture',
        input: choice.id === 'text-only' ? ['text'] : ['text', 'image'],
        contextWindow: 32000,
        maxTokens: 1024,
        reasoning: true,
        thinkingLevels: thinkingLevels(choice.id ?? model.id),
      },
      async stream(request, emit) {
        for await (const event of llm.stream(request)) emit(event);
      },
      async countInputTokens() {
        return undefined;
      },
    }),
  });
  ctx.provide('harnessModelPreference', { recent: () => model });
  ctx.provide('harnessToolExecutor', executor);
  if (protocol) ctx.provide('harnessToolProtocol', protocol);
  ctx.provide('harnessPrompt', { build: async () => 'Fixture', register: () => () => {} });
  if (retryModel) ctx.on('runs/model-retry', retryModel);
  const record = await sessions.create();
  type Run = Parameters<typeof executeSession>;
  const agent = {
    async prompt(
      ctx: Run[1],
      record: { id: Run[2] },
      text: string,
      emit: (event: RunStreamEvent) => void,
      options: {
        signal: AbortSignal;
        choice?: InboxItem['model'];
        images?: InboxItem['images'];
        thinkingLevel?: InboxItem['thinkingLevel'];
      },
    ) {
      const log = sessions.log(record.id);
      const { files, ...prepared } = prepareInput(
        text,
        (options.images ?? []).map(({ mimeType, data }, index) => ({
          name: 'image-' + index,
          mimeType,
          data,
        })),
      );
      sessions.storeAttachments(record.id, files);
      log.append(
        inboxRecord({
          type: 'enqueue',
          item: {
            id: randomUUID(),
            mode: 'queue',
            origin: { source: 'user' },
            ...prepared,
            ...(options.choice === undefined ? {} : { model: options.choice }),
            ...(options.thinkingLevel === undefined ? {} : { thinkingLevel: options.thinkingLevel }),
          },
        }),
      );
      const fiber = ctx.isolate('harnessRunRecords').plugin({
        provide: ['harnessRunRecords'],
        apply(scope) {
          scope.provide('harnessRunRecords', recordPublisher(emit));
        },
      });
      try {
        const { ctx: scope } = await fiber;
        while (new Inbox(log).pending().length)
          await runtime.start({ owner: 'session:' + record.id, signal: options.signal }, (task) =>
            withExecutionInput(
              scope,
              log,
              task,
              emit,
              (input) => executeSession(sessions, scope, record.id, input),
              () => undefined,
            ),
          ).result;
      } finally {
        await fiber.dispose();
      }
      const last = modelMessages(log).at(-1);
      return last?.role === 'assistant'
        ? last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
        : '';
    },
  };
  return { agent, ctx, sessions, tools, record };
}

const projectTimeline = createTimelineProjection().history;

function queueInput(
  sessions: Sessions,
  id: string,
  text: string,
  mode: InboxItem['mode'],
  attachments?: Attachment[],
  options?: Pick<InboxItem, 'model' | 'thinkingLevel'>,
) {
  const log = sessions.log(id);
  const model = options?.model ?? projectTimeline(log).selection?.model;
  const { files, ...prepared } = prepareInput(text, attachments);
  sessions.storeAttachments(id, files);
  log.append(
    inboxRecord({
      type: 'enqueue',
      item: {
        id: randomUUID(),
        mode,
        origin: { source: 'user' },
        ...prepared,
        ...options,
        ...(model ? { model } : {}),
      },
    }),
  );
  return inboxProjection(log).queue();
}

test('a custom tool protocol and executor can be selected independently', async (t) => {
  let requests = 0,
    executions = 0;
  const { agent, ctx, tools, record, sessions } = await fixture(
    t,
    {
      async *stream(request) {
        assert.match(request.systemPrompt, /custom protocol/);
        assert.equal(request.tools, undefined);
        yield { type: 'done', message: requests++ === 0 ? answer('call change') : answer() };
      },
    },
    undefined,
    undefined,
    {
      present: (systemPrompt, tools) => ({
        systemPrompt: systemPrompt + ' custom protocol: ' + tools.map((tool) => tool.name).join(', '),
      }),
      interpret: (message) =>
        message.content.some((part) => part.type === 'text' && part.text === 'call change')
          ? toolsAnswer(call('custom-call', 'change'))
          : message,
    },
    async (calls, _tools, execution) => {
      for (const call of calls) {
        await execution.deliver(
          {
            role: 'toolResult',
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: 'text', text: 'changed externally' }],
            timestamp: Date.now(),
            state: 'finished',
          },
          execution.signal,
        );
      }
    },
  );
  tools.register(
    defineTool({
      name: 'change',
      access: 'normal',
      description: 'Change',
      parameters: Type.Object({}),
      async execute() {
        executions++;
        return { state: 'finished', content: [{ type: 'text', text: 'changed' }] };
      },
    }),
  );
  await agent.prompt(ctx, record, 'Change it', () => {}, {
    signal: new AbortController().signal,
  });
  assert.equal(executions, 0);
  assert.equal(requests, 2);
  assert.ok(
    modelMessages(sessions.log(record.id)).some(
      (message) => message.role === 'toolResult' && message.toolCallId === 'custom-call',
    ),
  );
});

test('duplicate tool call identities fail before executing any side effect', async (t) => {
  let requests = 0,
    executions = 0;
  const { agent, ctx, tools, record } = await fixture(t, {
    async *stream() {
      yield {
        type: 'done',
        message:
          requests++ === 0 ? toolsAnswer(call('duplicate', 'change'), call('duplicate', 'change')) : answer(),
      };
    },
  });
  tools.register(
    defineTool({
      name: 'change',
      access: 'normal',
      description: 'Change',
      parameters: Type.Object({}),
      async execute() {
        executions++;
        return { state: 'finished', content: [{ type: 'text', text: 'changed' }] };
      },
    }),
  );
  await assert.rejects(
    agent.prompt(ctx, record, 'Change it', () => {}, {
      signal: new AbortController().signal,
    }),
    /duplicate.*tool|tool.*duplicate/i,
  );
  assert.equal(executions, 0);
});

test('tool execution uses the advertised registration and does not execute a hot replacement', async (t) => {
  let requests = 0,
    executions = 0;
  let replace: () => Promise<void>;
  const { agent, ctx, tools, record, sessions } = await fixture(t, {
    async *stream() {
      if (requests++ === 0) {
        await replace();
        yield { type: 'done', message: toolsAnswer(call('first-call', 'change')) };
      } else yield { type: 'done', message: answer() };
    },
  });
  const dispose = tools.register(
    defineTool({
      name: 'change',
      access: 'normal',
      description: 'Original',
      parameters: Type.Object({}),
      async execute() {
        executions++;
        return { state: 'finished', content: [{ type: 'text', text: 'original' }] };
      },
    }),
  );
  replace = async () => {
    await dispose();
    tools.register(
      defineTool({
        name: 'change',
        access: 'normal',
        description: 'Replacement',
        parameters: Type.Object({}),
        async execute() {
          executions++;
          return { state: 'finished', content: [{ type: 'text', text: 'replacement' }] };
        },
      }),
    );
  };
  await agent.prompt(ctx, record, 'Change it', () => {}, {
    signal: new AbortController().signal,
  });
  assert.equal(executions, 0);
  assert.equal(
    modelMessages(sessions.log(record.id)).find((message) => message.role === 'toolResult')?.state,
    'error',
  );
});

test('malformed tool arguments become durable error results without invoking the tool', async (t) => {
  let requests = 0,
    executions = 0;
  const { agent, ctx, tools, record, sessions } = await fixture(t, {
    async *stream(request) {
      if (requests++ === 0)
        yield { type: 'done', message: toolsAnswer(call('invalid-call', 'inspect', { path: 42 })) };
      else {
        assert.equal(request.messages.at(-1)?.role, 'toolResult');
        const result = request.messages.at(-1);
        assert.ok(result?.role === 'toolResult');
        assert.equal(result.state, 'error');
        yield { type: 'done', message: answer('Recovered') };
      }
    },
  });
  tools.register(
    defineTool({
      name: 'inspect',
      access: 'always',
      description: 'Inspect',
      parameters: Type.Object({ path: Type.String() }),
      async execute() {
        executions++;
        return { state: 'finished', content: [] };
      },
    }),
  );
  assert.equal(
    await agent.prompt(ctx, record, 'Inspect', () => {}, {
      signal: new AbortController().signal,
    }),
    'Recovered',
  );
  assert.equal(executions, 0);
  assert.equal(
    modelMessages(sessions.log(record.id)).filter((message) => message.role === 'toolResult').length,
    1,
  );
});

test('cancellation closes the whole tool batch durably and never executes later tools', async (t) => {
  const controller = new AbortController();
  let ranFirst = 0,
    ranSecond = 0;
  const { agent, ctx, tools, record, sessions } = await fixture(t, {
    async *stream() {
      yield { type: 'done', message: toolsAnswer(call('one', 'first'), call('two', 'second')) };
    },
  });
  tools.register(
    defineTool({
      name: 'first',
      access: 'always',
      description: 'First',
      parameters: Type.Object({}),
      async execute(_args, { signal }) {
        ranFirst++;
        controller.abort(new Error('Stopped by test'));
        signal?.throwIfAborted();
        return { state: 'finished', content: [] };
      },
    }),
  );
  tools.register(
    defineTool({
      name: 'second',
      access: 'always',
      description: 'Second',
      parameters: Type.Object({}),
      async execute() {
        ranSecond++;
        return { state: 'finished', content: [] };
      },
    }),
  );
  await assert.rejects(
    agent.prompt(ctx, record, 'Run tools', () => {}, { signal: controller.signal }),
    /Stopped by test/,
  );
  const results = modelMessages(sessions.log(record.id)).filter((message) => message.role === 'toolResult');
  assert.equal(ranFirst, 1);
  assert.equal(ranSecond, 0);
  assert.deepEqual(
    results.map(({ toolCallId, state }) => [toolCallId, state]),
    [
      ['one', 'cancelled'],
      ['two', 'skipped'],
    ],
  );
});

test('identical queued text preserves each attachment identity and is delivered exactly once', async (t) => {
  let entered: () => void = () => {
    throw new Error('Not started');
  };
  let release: () => void = () => {
    throw new Error('Not started');
  };
  let requests = 0;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const { agent, ctx, record, sessions } = await fixture(t, {
    async *stream() {
      if (requests++ === 0) {
        entered();
        await hold;
      }
      yield { type: 'done', message: answer() };
    },
  });
  const run = agent.prompt(ctx, record, 'Initial', () => {}, {
    signal: new AbortController().signal,
  });
  await ready;
  const data = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  await queueInput(sessions, record.id, 'Same text', 'queue', [
    { name: 'first.png', mimeType: 'image/png', data },
  ]);
  await queueInput(sessions, record.id, 'Same text', 'queue', [
    { name: 'second.png', mimeType: 'image/png', data },
  ]);
  release();
  await run;
  const users = projectTimeline(sessions.log(record.id))
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
  assert.equal(requests, 3);
  assert.equal(users.length, 3);
  assert.deepEqual(
    users.slice(1).map(({ attachments }) => expectPresent(attachments?.[0], 'queued attachment').name),
    ['first.png', 'second.png'],
  );
  const stored = users
    .slice(1)
    .map(({ attachments }) =>
      sessions
        .readAttachment(record.id, expectPresent(attachments?.[0]?.id, 'queued attachment identity'))
        ?.toString('base64'),
    );
  assert.deepEqual(stored, [data, data]);
  assert.deepEqual(inboxProjection(sessions.log(record.id)).queue(), []);
});

test('steered and queued inputs apply the selected model and thinking level at delivery', async (t) => {
  let started = () => {};
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const requests: [string, ThinkingLevel | undefined][] = [];
  const { agent, ctx, sessions, record, tools } = await fixture(
    t,
    {
      async *stream(request) {
        requests.push([request.model.id, request.thinkingLevel]);
        if (requests.length === 1) {
          started();
          await hold;
          yield { type: 'done', message: toolsAnswer(call('steered-call', 'first')) };
        } else {
          if (requests.length === 2) {
            const result = request.messages.find((message) => message.role === 'toolResult');
            assert.equal(result?.state, 'finished');
            const input = request.messages
              .filter((message) => message.role === 'user')
              .map((message) =>
                message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''),
              );
            assert.deepEqual(input.slice(-3), [
              'Actual instruction',
              'Another instruction',
              'Background event',
            ]);
          }
          yield { type: 'done', message: answer() };
        }
      },
    },
    undefined,
    (id) => (id === 'new-model' ? ['low'] : ['low', 'medium', 'high', 'xhigh', 'max']),
  );
  tools.register(
    defineTool({
      name: 'first',
      access: 'always',
      description: 'Finish despite steering',
      parameters: Type.Object({}),
      async execute() {
        return { state: 'finished', content: [] };
      },
    }),
  );
  const run = agent.prompt(ctx, record, 'Initial', () => {}, {
    signal: new AbortController().signal,
    thinkingLevel: 'off',
  });
  await ready;
  const log = sessions.log(record.id);
  log.append(
    inboxRecord({
      type: 'enqueue',
      item: {
        id: 'stale-level',
        mode: 'steer',
        origin: { source: 'user' },
        original: { userText: 'Stale instruction', attachments: [] },
        text: 'Stale instruction',
        images: [],
        model: { provider: model.provider, id: 'new-model' },
        thinkingLevel: 'high',
      },
    }),
  );
  postEvent(log, { namespace: 'fixture', key: 'event', title: 'Event', text: 'Background event' });
  await queueInput(sessions, record.id, 'Actual instruction', 'steer');
  await queueInput(sessions, record.id, 'Another instruction', 'steer');
  await queueInput(sessions, record.id, 'Switch to a reasoning model', 'queue', undefined, {
    model: { ...model, id: 'reasoning-model' },
    thinkingLevel: 'high',
  });
  await queueInput(sessions, record.id, 'Switch model', 'queue', undefined, {
    model: { ...model, id: 'new-model' },
  });
  const queue = await queueInput(sessions, record.id, 'Cancel me', 'queue');
  new Inbox(log).cancel(
    expectPresent(
      queue.find(({ text }) => text === 'Cancel me'),
      'cancelled entry',
    ).id,
  );
  release();
  await run;
  assert.deepEqual(requests, [
    ['native', 'off'],
    ['native', 'off'],
    ['reasoning-model', 'high'],
    ['new-model', undefined],
  ]);
  assert.deepEqual(projectTimeline(log).selection?.model, { ...model, id: 'new-model' });
  assert.equal(
    modelMessages(log)
      .filter((message) => message.role === 'toolResult')
      .find(({ toolCallId }) => toolCallId === 'steered-call')?.state,
    'finished',
  );
  assert.deepEqual(new Inbox(log).pending(), []);
  assert.deepEqual(
    inboxProjection(log)
      .queue()
      .map(({ id, state }) => [id, state]),
    [['stale-level', 'failed']],
  );
  assert.equal(log.entries().filter((entry) => transcriptMessage(entry)?.messageId).length, 5);
});

test(
  'opted-in tools overlap, persist independently and respect serial barriers',
  { timeout: 5000 },
  async (t) => {
    let requests = 0;
    const { agent, ctx, tools, record, sessions } = await fixture(t, {
      async *stream() {
        yield {
          type: 'done',
          message:
            requests++ === 0
              ? toolsAnswer(
                  call('before', 'serial'),
                  call('one', 'parallel', { wait: true }),
                  call('two', 'parallel', { wait: false }),
                  call('after', 'serial'),
                )
              : answer(),
        };
      },
    });
    const log = () =>
      sessions
        .log(record.id)
        .branch()
        .map((entry) => transcriptMessage(entry)?.message)
        .filter((message) => message?.role === 'toolResult');
    const started: string[] = [];
    let release: () => void = () => {
      throw new Error('Not started');
    };
    const waitForDurability = new Promise<void>((resolve) => {
      release = resolve;
    });
    tools.register(
      defineTool({
        name: 'parallel',
        access: 'always',
        description: 'Parallel',
        parameters: Type.Object({ wait: Type.Boolean() }),
        isConcurrencySafe: ({ wait }) => typeof wait === 'boolean',
        async execute({ wait }, { callId: id, signal }) {
          started.push(id);
          if (wait) {
            await Promise.race([
              waitForDurability,
              new Promise<never>((_, reject) =>
                signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
              ),
            ]);
          }
          return { state: 'finished', content: [{ type: 'text', text: id }] };
        },
      }),
    );
    tools.register(
      defineTool({
        name: 'serial',
        access: 'always',
        description: 'Serial',
        parameters: Type.Object({}),
        async execute(_args, { callId: id }) {
          started.push(id);
          return { state: 'finished', content: [] };
        },
      }),
    );
    const snapshots: string[][] = [];
    const committed = ({ commit }: SessionChange) => {
      const message = transcriptMessage(commit?.entry)?.message;
      if (message?.role !== 'toolResult') return;
      snapshots.push(log().map(({ toolCallId }) => toolCallId));
      if (message.toolCallId === 'two') release();
    };
    const unsubscribe = ctx.on('session/changed', committed);
    try {
      await agent.prompt(ctx, record, 'Run batch', () => {}, { signal: AbortSignal.timeout(3000) });
    } finally {
      unsubscribe();
    }
    assert.deepEqual(started, ['before', 'one', 'two', 'after']);
    assert.deepEqual(snapshots, [
      ['before'],
      ['before', 'two'],
      ['before', 'two', 'one'],
      ['before', 'two', 'one', 'after'],
    ]);
  },
);

test('the retry policy cannot replay a model attempt after output has streamed', async (t) => {
  let requests = 0,
    retries = 0;
  const { agent, ctx, record } = await fixture(
    t,
    {
      async *stream() {
        requests++;
        yield { type: 'text-delta', text: 'Partial' };
        throw new Error('Transport closed after output');
      },
    },
    async () => {
      retries++;
      return 0;
    },
  );
  const deltas: string[] = [];
  await assert.rejects(
    agent.prompt(
      ctx,
      record,
      'Generate',
      (event) => {
        if (event.type === 'delta') deltas.push(event.text);
      },
      { signal: new AbortController().signal },
    ),
    /Transport closed after output/,
  );
  assert.deepEqual({ requests, retries, deltas }, { requests: 1, retries: 0, deltas: ['Partial'] });
  const attempts = ctx.harnessSessions
    .log(record.id)
    .entries()
    .map(modelRecord)
    .filter((entry) => entry?.type === 'model-attempt');
  assert.equal(attempts.length, 1);
  const [attempt] = attempts;
  assert.ok(attempt);
  assert.equal(attempt.usage, undefined);
  assert.ok(attempt.firstTokenMs !== undefined && attempt.firstTokenMs <= attempt.elapsedMs);
});

test('request recovery composes with prepared parameters and repeatable message projection', async (t) => {
  let requests = 0;
  let preparations = 0;
  let recoveries = 0;
  let presentations = 0;
  let projections = 0;
  const { agent, ctx, record } = await fixture(
    t,
    {
      async *stream(request) {
        requests++;
        assert.equal(request.maxTokens, 512);
        assert.equal(
          request.systemPrompt,
          requests === 1 ? 'Fixture [presented] [prepared]' : 'Fixture [presented] [prepared] [repair]',
        );
        assert.deepEqual(
          request.messages.flatMap((message) =>
            message.content.filter((part) => part.type === 'text').map((part) => part.text),
          ),
          requests === 3 ? ['Rebuilt', 'Temporary context'] : ['Recover', 'Temporary context'],
        );
        if (requests < 3) {
          yield {
            type: 'done',
            message: {
              ...answer(),
              content: [],
              stopReason: 'error',
              errorMessage: 'Context limit',
              errorKind: 'context-overflow',
            },
          };
        } else {
          yield { type: 'done', message: answer() };
        }
      },
    },
    undefined,
    undefined,
    {
      interpret: (message) => message,
      present(systemPrompt, tools) {
        presentations++;
        return { systemPrompt: systemPrompt + ' [presented]', tools: [...tools] };
      },
    },
  );
  ctx.on('runs/project-messages', (messages) => {
    projections++;
    return [
      ...messages,
      { role: 'user', timestamp: 0, content: [{ type: 'text', text: 'Temporary context' }] },
    ];
  });
  ctx.on('runs/prepare-request', (request) => {
    preparations++;
    return { ...request, maxTokens: 512, systemPrompt: request.systemPrompt + ' [prepared]' };
  });
  ctx.on('runs/recover-request', async (request, step) => {
    assert.equal(step.failure.kind, 'context-overflow');
    recoveries++;
    if (recoveries === 1) return { ...request, systemPrompt: request.systemPrompt + ' [repair]' };
    const { inputMeasurement: _, ...settings } = request;
    return {
      ...settings,
      messages: await step.projectMessages(
        [{ role: 'user', timestamp: 0, content: [{ type: 'text', text: 'Rebuilt' }] }],
        step.signal,
      ),
    };
  });
  assert.equal(
    await agent.prompt(ctx, record, 'Recover', () => {}, {
      signal: new AbortController().signal,
    }),
    'Done',
  );
  assert.deepEqual(
    { requests, preparations, recoveries, presentations, projections },
    { requests: 3, preparations: 1, recoveries: 2, presentations: 1, projections: 2 },
  );
  const entries = ctx.harnessSessions.log(record.id).entries();
  const ledger = entries.map(modelRecord);
  const versions = ledger.filter((entry) => entry?.type === 'model-request');
  const attempts = ledger.filter((entry) => entry?.type === 'model-attempt');
  assert.deepEqual(
    attempts.map(({ requestId }) => requestId),
    versions.map(({ id }) => id),
  );
  assert.deepEqual(
    versions.map((request) => request.purpose === 'step' && request.step),
    [1, 1, 1],
  );
  assert.equal(new Set(versions.map(({ taskId }) => taskId)).size, 1);
});

test('text models see historical placeholders in the request and audit snapshot, while new images are rejected', async (t) => {
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  const modelImage = { ...image, data: 'iVBORw0KGgoA' };
  const { agent, ctx, record, sessions } = await fixture(t, {
    async *stream(request) {
      assert.match(JSON.stringify(request.messages), /Image unavailable to this model/);
      assert.doesNotMatch(JSON.stringify(request.messages), /iVBORw0KGgo/);
      yield { type: 'done', message: answer() };
    },
  });
  const log = sessions.log(record.id);
  const { files, original } = prepareInput('', [
    { name: 'picture.png', mimeType: image.mimeType, data: image.data },
  ]);
  sessions.storeAttachments(record.id, files);
  log.append(
    messageRecord({
      runId: 'historical-run',
      message: { role: 'user', content: [modelImage], timestamp: 1 },
      presentation: original,
      origin: { source: 'user' },
    }),
  );
  assert.deepEqual(modelMessages(log)[0]?.content, [modelImage]);
  const choice = { ...model, id: 'text-only' },
    signal = new AbortController().signal;
  await agent.prompt(ctx, record, 'Continue with text', () => {}, { signal, choice });
  const request = expectPresent(
    modelAuditEntries(log).find(({ type }) => type === 'model-request'),
    'recorded model request',
  );
  assert.doesNotMatch(JSON.stringify(requestSnapshot(log, request.id)), /iVBORw0KGgo/);
  assert.match(JSON.stringify(requestSnapshot(log, request.id)), /Image unavailable/);
  const [historical] = projectTimeline(log).timeline.filter(isViewMessage);
  assert.ok(historical?.role === 'user');
  assert.deepEqual(historical.attachments, original.attachments);
  assert.equal(
    sessions
      .readAttachment(record.id, expectPresent(original.attachments[0], 'original attachment').id)
      ?.toString('base64'),
    image.data,
  );
  const previous = projectTimeline(log);
  await assert.rejects(
    agent.prompt(ctx, record, 'New image', () => {}, { signal, choice, images: [image] }),
    /does not support image/,
  );
  assert.deepEqual(projectTimeline(log), previous);
});
