import { isViewMessage } from '@mini-harness/sessions/message';
import type { ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { expectPresent } from '../../../test/support/required.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { Type } from 'typebox';
import { randomUUID } from 'node:crypto';
import { Inbox } from '../src/inbox.ts';
import type { Attachment } from '@mini-harness/input/message';
import type { InboxItem } from '@mini-harness/sessions/log-api';
import type { RunStreamEvent } from '../src/shared/stream.ts';
import { SessionRun } from '../src/session-run.ts';
import { nativeExecutor } from '@mini-harness/tools/execution';
import { readToolRecord } from '@mini-harness/tools/record';
import type { SessionStore } from '@mini-harness/sessions/records';
import { startTestProfile } from '../../../test/support/profile.ts';
import { defineTool } from '@mini-harness/tools/api';
import type { LlmAdapter, NativeAssistantMessage, ToolCallPart } from '@mini-harness/llm/api';
import type { ModelRetry } from '@mini-harness/agent/api';
import { createFixturePaths } from '../../../test/support/mock-provider.ts';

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
  retryModel?: () => Promise<ModelRetry>,
  thinkingLevels: (id: string) => ThinkingLevel[] | undefined = () => undefined,
  executor = nativeExecutor,
) {
  const { root, paths } = createFixturePaths('http://127.0.0.1:1/v1');
  const app = await startTestProfile(paths, 'execution', [
    { name: '@mini-harness/transport-runtime' },
    { name: '@mini-harness/plugins-runtime' },
    { name: '@mini-harness/workspaces' },
    { name: '@mini-harness/sessions' },
    { name: '@mini-harness/tasks' },
    { name: '@mini-harness/tools' },
    { name: '@mini-harness/llm' },
    { name: '@mini-harness/agent', config: { maxTurns: 8 } },
  ]);
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const ctx = app.ctx.isolate('harnessLlm');
  const { harnessSessions: sessions, harnessTools: tools, harnessTasks: runtime } = ctx;
  ctx.provide('harnessModels', {
    list: () => [],
    register: () => () => {},
    available: async () => [],
    resolve: (choice) => ({
      model: choice,
      capabilities: {
        id: model.id,
        name: 'Fixture',
        input: choice.id === 'text-only' ? ['text'] : ['text', 'image'],
        contextWindow: 32000,
        maxTokens: 1024,
        reasoning: true,
        thinkingLevels: thinkingLevels(choice.id),
      },
    }),
  });
  ctx.provide('harnessLlm', {
    async stream(
      request: Parameters<LlmAdapter['stream']>[0],
      emit: (event: import('@mini-harness/llm/api').LlmEvent) => void,
    ) {
      for await (const event of llm.stream(request)) emit(event);
    },
    register: () => () => {},
    select: () => undefined,
  });
  ctx.provide('harnessToolExecutor', executor);
  ctx.provide('harnessPrompt', { build: async () => 'Fixture', register: () => () => {} });
  if (retryModel) ctx.on('agent/model-retry', retryModel);
  const sessionRun = new SessionRun(sessions);
  const record = sessions.create();
  type Prompt = Parameters<SessionRun['prompt']>;
  const agent = {
    async prompt(
      ctx: Prompt[0],
      record: Prompt[1],
      text: string,
      emit: Prompt[2],
      options: Omit<Prompt[3], 'task' | 'revision'> & {
        choice?: InboxItem['model'];
        images?: InboxItem['images'];
        thinkingLevel?: InboxItem['thinkingLevel'];
      },
    ) {
      const log = sessions.log(record.id);
      log.append({
        type: 'inbox-enqueued',
        item: {
          id: randomUUID(),
          mode: 'queue',
          text,
          images: options.images ?? [],
          model: options.choice,
          thinkingLevel: options.thinkingLevel,
        },
      });
      let answer = '';
      while (log.inbox().length)
        answer = await runtime.start({ owner: 'session:' + record.id, signal: options.signal }, (task) =>
          sessionRun.prompt(ctx, record, emit, { ...options, signal: task.signal, task }),
        ).result;
      return answer;
    },
  };
  return { agent, ctx, sessions, tools, record };
}

function queueInput(
  sessions: SessionStore,
  id: string,
  text: string,
  mode: InboxItem['mode'],
  attachments?: Attachment[],
  options?: Pick<InboxItem, 'model' | 'thinkingLevel'>,
) {
  const log = sessions.log(id);
  const model = options?.model ?? log.projection().model;
  log.append({
    type: 'inbox-enqueued',
    item: { id: randomUUID(), mode, ...sessions.prepareInput(id, text, attachments), ...options, model },
  });
  return log.queue();
}

test('an alternative executor owns the model protocol and executes without the registered implementation', async (t) => {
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
      ...nativeExecutor,
      present: (systemPrompt, tools) => ({
        systemPrompt: systemPrompt + ' custom protocol: ' + tools.map((tool) => tool.name).join(', '),
      }),
      interpret: (message) =>
        message.content.some((part) => part.type === 'text' && part.text === 'call change')
          ? toolsAnswer(call('custom-call', 'change'))
          : message,
      async execute(calls, _tools, execution) {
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
    },
  );
  tools.register(
    defineTool({
      name: 'change',
      description: 'Change',
      parameters: Type.Object({}),
      async execute() {
        executions++;
        return { state: 'finished', content: [{ type: 'text', text: 'changed' }] };
      },
    }),
  );
  await agent.prompt(ctx, record, 'Change it', () => {}, {
    fallback: model,
    signal: new AbortController().signal,
  });
  assert.equal(executions, 0);
  assert.equal(requests, 2);
  assert.ok(
    sessions
      .log(record.id)
      .projection()
      .contextMessages.some(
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
      fallback: model,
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
    fallback: model,
    signal: new AbortController().signal,
  });
  assert.equal(executions, 0);
  assert.equal(
    sessions
      .log(record.id)
      .projection()
      .contextMessages.find((message) => message.role === 'toolResult')?.state,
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
      fallback: model,
      signal: new AbortController().signal,
    }),
    'Recovered',
  );
  assert.equal(executions, 0);
  assert.equal(
    sessions
      .log(record.id)
      .projection()
      .contextMessages.filter((message) => message.role === 'toolResult').length,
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
      description: 'Second',
      parameters: Type.Object({}),
      async execute() {
        ranSecond++;
        return { state: 'finished', content: [] };
      },
    }),
  );
  await assert.rejects(
    agent.prompt(ctx, record, 'Run tools', () => {}, { fallback: model, signal: controller.signal }),
    /Stopped by test/,
  );
  const results = sessions
    .log(record.id)
    .projection()
    .contextMessages.filter((message) => message.role === 'toolResult');
  assert.equal(ranFirst, 1);
  assert.equal(ranSecond, 0);
  assert.deepEqual(
    results.map(({ toolCallId, state }) => [toolCallId, state]),
    [
      ['one', 'cancelled'],
      ['two', 'skipped'],
    ],
  );
  assert.deepEqual(
    sessions
      .log(record.id)
      .projection()
      .timeline.flatMap((entry) => (entry.type === 'record' ? [readToolRecord(entry)?.state] : []))
      .filter(Boolean),
    ['cancelled', 'skipped'],
  );
});

test('interrupted calls receive an error record before the next prompt and are not retried', async (t) => {
  let executed = 0;
  const { agent, ctx, tools, record, sessions } = await fixture(t, {
    async *stream(request) {
      const results = request.messages.filter((message) => message.role === 'toolResult');
      assert.equal(results.length, 1);
      assert.equal(results[0].state, 'cancelled');
      yield { type: 'done', message: answer() };
    },
  });
  tools.register(
    defineTool({
      name: 'change',
      description: 'Change',
      parameters: Type.Object({}),
      async execute() {
        executed++;
        return { state: 'finished', content: [] };
      },
    }),
  );
  sessions.log(record.id).append({ type: 'message', message: toolsAnswer(call('interrupted', 'change')) });
  await agent.prompt(ctx, record, 'Continue', () => {}, {
    fallback: model,
    signal: new AbortController().signal,
  });
  assert.equal(executed, 0);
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
    fallback: model,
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
  const users = sessions
    .log(record.id)
    .projection()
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
  assert.deepEqual(sessions.log(record.id).queue(), []);
});

test('steering accepts off, skips deterministic failures and resets incompatible inherited thinking for a new model', async (t) => {
  let started = () => {};
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(() => release());
  const levels: (string | undefined)[] = [];
  const events: RunStreamEvent[] = [];
  const { agent, ctx, sessions, record, tools } = await fixture(
    t,
    {
      async *stream(request) {
        levels.push(request.thinkingLevel);
        if (levels.length === 1) {
          started();
          await hold;
          yield { type: 'done', message: toolsAnswer(call('steered-call', 'first')) };
        } else {
          if (levels.length === 2) {
            const result = request.messages.find((message) => message.role === 'toolResult');
            assert.equal(result?.state, 'skipped');
            assert.match(JSON.stringify(result?.content), /steering message arrived/);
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
      description: 'Should be skipped',
      parameters: Type.Object({}),
      async execute() {
        events.push({ type: 'error', error: 'The skipped tool was executed' });
        return { state: 'finished', content: [] };
      },
    }),
  );
  const run = agent.prompt(
    ctx,
    record,
    'Initial',
    (event) => {
      events.push(event);
    },
    {
      fallback: model,
      signal: new AbortController().signal,
      thinkingLevel: 'off',
    },
  );
  await ready;
  const log = sessions.log(record.id);
  log.append({
    type: 'inbox-enqueued',
    item: {
      id: 'stale-level',
      mode: 'steer',
      text: 'Stale instruction',
      images: [],
      model: { provider: model.provider, id: 'new-model' },
      thinkingLevel: 'high',
    },
  });
  await queueInput(sessions, record.id, 'Actual instruction', 'steer');
  await queueInput(sessions, record.id, 'Keep reasoning', 'queue', undefined, {
    thinkingLevel: 'high',
  });
  await queueInput(sessions, record.id, 'Switch model', 'queue', undefined, {
    model: { ...model, id: 'new-model' },
  });
  const queue = await queueInput(sessions, record.id, 'Cancel me', 'queue');
  new Inbox(log).cancel(
    'User cancelled',
    expectPresent(
      queue.find(({ summary }) => summary === 'Cancel me'),
      'cancelled entry',
    ).id,
  );
  release();
  await run;
  assert.deepEqual(levels, ['off', 'off', 'high', undefined]);
  assert.ok(!events.some(({ type }) => type === 'error'));
  assert.deepEqual(
    log
      .projection()
      .timeline.flatMap((entry) => (entry.type === 'record' ? [readToolRecord(entry)?.state] : []))
      .filter(Boolean),
    ['skipped'],
  );
  assert.equal(
    log
      .projection()
      .contextMessages.filter((message) => message.role === 'toolResult')
      .find(({ toolCallId }) => toolCallId === 'steered-call')?.state,
    'skipped',
  );
  assert.deepEqual(log.inbox(), []);
  assert.deepEqual(
    log.queue().map(({ id, state }) => [id, state]),
    [['stale-level', 'failed']],
  );
  assert.ok(log.entries().some(({ type }) => type === 'inbox-cancelled'));
  assert.equal(log.entries().filter((entry) => entry.type === 'message' && entry.inboxId).length, 4);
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
        .projection()
        .contextMessages.filter((message) => message.role === 'toolResult');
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
        description: 'Serial',
        parameters: Type.Object({}),
        async execute(_args, { callId: id }) {
          started.push(id);
          return { state: 'finished', content: [] };
        },
      }),
    );
    const snapshots: string[][] = [];
    const lifetime = new AbortController();
    sessions.events.addEventListener(
      'change',
      (event) => {
        if (!(event instanceof CustomEvent) || event.detail.id !== record.id) return;
        for (const entry of event.detail.record?.records ?? []) {
          const tool = readToolRecord(entry);
          if (tool?.state !== 'finished') continue;
          snapshots.push(log().map(({ toolCallId }) => toolCallId));
          if (tool.callId === 'two') release();
        }
      },
      { signal: lifetime.signal },
    );
    try {
      await agent.prompt(ctx, record, 'Run batch', () => {}, {
        fallback: model,
        signal: AbortSignal.timeout(3000),
      });
    } finally {
      lifetime.abort();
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
      return {};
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
      { fallback: model, signal: new AbortController().signal },
    ),
    /Transport closed after output/,
  );
  assert.deepEqual({ requests, retries, deltas }, { requests: 1, retries: 0, deltas: ['Partial'] });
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
      ...nativeExecutor,
      present(systemPrompt, tools, step) {
        presentations++;
        return nativeExecutor.present(systemPrompt + ' [presented]', tools, step);
      },
    },
  );
  ctx.on('agent/project-messages', (messages) => {
    projections++;
    return [
      ...messages,
      { role: 'user', timestamp: 0, content: [{ type: 'text', text: 'Temporary context' }] },
    ];
  });
  ctx.on('agent/prepare-request', (request) => {
    preparations++;
    return { ...request, maxTokens: 512, systemPrompt: request.systemPrompt + ' [prepared]' };
  });
  ctx.on('agent/recover-request', async (request, step) => {
    assert.equal(step.failure.kind, 'context-overflow');
    recoveries++;
    if (recoveries === 1) return { ...request, systemPrompt: request.systemPrompt + ' [repair]' };
    return {
      ...request,
      messages: await step.projectMessages(
        [{ role: 'user', timestamp: 0, content: [{ type: 'text', text: 'Rebuilt' }] }],
        step.signal,
      ),
      inputMeasurement: undefined,
    };
  });
  assert.equal(
    await agent.prompt(ctx, record, 'Recover', () => {}, {
      fallback: model,
      signal: new AbortController().signal,
    }),
    'Done',
  );
  assert.deepEqual(
    { requests, preparations, recoveries, presentations, projections },
    { requests: 3, preparations: 1, recoveries: 2, presentations: 1, projections: 2 },
  );
});

test('a queued follow-up can preselect the next model and thinking level', async (t) => {
  let release: () => void = () => {
    throw new Error('Not started');
  };
  let entered: () => void = () => {
    throw new Error('Not started');
  };
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  t.after(() => release());
  const seen: { model: string; thinking: string }[] = [];
  const { agent, ctx, record, sessions } = await fixture(t, {
    async *stream(request) {
      seen.push({ model: request.model.id, thinking: request.thinkingLevel ?? 'off' });
      if (seen.length === 1) {
        entered();
        await held;
      }
      yield { type: 'done', message: answer() };
    },
  });
  const pending = agent.prompt(ctx, record, 'Initial', () => {}, {
    fallback: model,
    signal: new AbortController().signal,
  });
  await started;
  await queueInput(sessions, record.id, 'Follow up', 'queue', undefined, {
    model: { provider: 'fixture', id: 'next-model' },
    thinkingLevel: 'medium',
  });
  release();
  await pending;
  assert.deepEqual(seen, [
    { model: 'native', thinking: 'off' },
    { model: 'next-model', thinking: 'medium' },
  ]);
  assert.deepEqual(sessions.log(record.id).projection().model, { provider: 'fixture', id: 'next-model' });
  assert.deepEqual(sessions.log(record.id).inbox(), []);
});

test('text models see historical placeholders in the request and audit snapshot, while new images are rejected', async (t) => {
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgo=' };
  const { agent, ctx, record, sessions } = await fixture(t, {
    async *stream(request) {
      assert.match(JSON.stringify(request.messages), /Image unavailable to this model/);
      assert.doesNotMatch(JSON.stringify(request.messages), /iVBORw0KGgo=/);
      yield { type: 'done', message: answer() };
    },
  });
  const log = sessions.log(record.id);
  log.append({ type: 'message', message: { role: 'user', content: [image], timestamp: 1 } });
  const choice = { ...model, id: 'text-only' },
    signal = new AbortController().signal;
  await agent.prompt(ctx, record, 'Continue with text', () => {}, { signal, choice });
  const request = expectPresent(
    log.entries().find(({ type }) => type === 'model-request'),
    'recorded model request',
  );
  assert.doesNotMatch(JSON.stringify(log.requestSnapshot(request.id)), /iVBORw0KGgo=/);
  assert.match(JSON.stringify(log.requestSnapshot(request.id)), /Image unavailable/);
  assert.match(JSON.stringify(log.projection().timeline.filter(isViewMessage)), /iVBORw0KGgo=/);
  const previous = log.projection();
  await assert.rejects(
    agent.prompt(ctx, record, 'New image', () => {}, { signal, choice, images: [image] }),
    /does not support image/,
  );
  assert.deepEqual(log.projection(), previous);
});
