import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import { sendRun, toolRecords } from '../support/runs.ts';
import { storedMessage } from '@mini-harness/conversation/model-context';
import { isUserRecord, messageRecord, transcriptMessage } from '@mini-harness/conversation/transcript';

const tool = 'ask_user_question';
const questions = [
  {
    text: 'Which scope?',
    selection: 'single',
    options: [{ label: 'Whole project' }, { label: 'Current module' }],
    recommended: [1],
  },
  {
    text: 'Which outputs?',
    selection: 'multiple',
    options: [{ label: 'Report' }, { label: 'Summary' }],
    recommended: [0, 1],
  },
];
const reply = ({ messages }: { messages: { role: string; content: string }[] }) =>
  messages.at(-1)?.content === 'Ask' ? { tool, args: { questions } } : 'Continued';

test('a read-only root can answer a waiting tool while ordinary input remains available', async (t) => {
  const { app, request } = await fixture(t, reply);
  const ctx = app.runtime.ctx;
  const { id } = await ctx.harnessSessions.create();
  const child = await ctx.harnessSessions.create({ ownerId: id });
  const execution = ctx.harnessConversation;
  ctx.harnessConversationPermissions.set(id, 'readOnly');
  assert.ok(!ctx.harnessTools.list({ resourceId: child.id }).some(({ name }) => name === tool));
  const path = '/sessions/' + id + '/questions';
  execution.send(id, { message: 'Ask', origin: { source: 'user' } });
  const run = expectPresent(execution.currentRun(id), 'question Run');
  const {
    body: {
      batches: [batch],
    },
  } = await waitUntil(
    () => request(path),
    ({ body }) => body.batches?.[0]?.state === 'waiting',
  );
  assert.equal(execution.inputRestriction(id), undefined);
  for (const mode of ['queue', 'steer'] as const)
    execution.send(id, { message: mode + ' follow-up', mode, origin: { source: 'user' } });
  assert.deepEqual(
    execution.snapshot(id).queue.map(({ mode }) => mode),
    ['queue'],
  );
  assert.ok(
    execution
      .snapshot(id)
      .timeline.some((entry) => entry.type === 'input' && entry.text === 'steer follow-up'),
  );
  assert.equal((await request(path)).body.batches[0].state, 'waiting');
  const valid = { runId: batch.runId, callId: batch.callId, answers: [{ options: [1] }, null] };
  const invalid = { ...valid, answers: [{ options: [0, 1] }, null] };
  assert.equal((await request(path, 'POST', invalid)).status, 400);
  const submitted = await Promise.all([request(path, 'POST', valid), request(path, 'POST', valid)]);
  assert.deepEqual(submitted.map(({ status }) => status).sort(), [200, 409]);
  await run.result;
  const answer = 'Answers to your questions\n\nWhich scope?\n- Current module\n\nWhich outputs?\nSkipped';
  const last = toolRecords(execution.history(id).timeline).at(-1)?.content;
  assert.deepEqual(last?.content, [{ type: 'text', text: answer }]);
  const log = ctx.harnessSessions.log(id);
  const branch = log.branch();
  const answerRecords = branch.filter(
    (entry) => entry.type === 'plugin-record' && entry.namespace === 'questions/answer',
  );
  assert.equal(answerRecords.length, 1);
  const committed = expectPresent(answerRecords[0], 'committed question answer');
  assert.ok(committed.type === 'plugin-record');
  assert.deepEqual(committed.data, { runId: batch.runId, callId: batch.callId, reply: answer });
  const delivered = branch.find((entry) => {
    const message = storedMessage(log, entry)?.message;
    return message?.role === 'toolResult' && message.toolCallId === batch.callId;
  });
  assert.ok(delivered && delivered.seq > committed.seq);
  assert.deepEqual((await request(path)).body.batches[0], {
    runId: batch.runId,
    callId: batch.callId,
    questions,
    state: 'answered',
    reply: answer,
  });
  const followUps = () =>
    ctx.harnessSessions.inspectLog(id, (log) =>
      log.branch().flatMap((entry) => {
        const record = transcriptMessage(entry);
        return isUserRecord(record) && record.presentation.userText.endsWith(' follow-up')
          ? [{ text: record.presentation.userText, runId: record.runId }]
          : [];
      }),
    );
  const [steer, queue] = await waitUntil(followUps, (inputs) => inputs.length === 2);
  assert.deepEqual(steer, { text: 'steer follow-up', runId: run.id });
  assert.ok(queue);
  assert.equal(queue.text, 'queue follow-up');
  assert.notEqual(queue.runId, run.id);
  await execution.currentRun(id)?.result;

  const before = (await request(path)).body.batches;
  await sendRun(ctx, id, 'Unrelated follow-up');
  assert.deepEqual((await request(path)).body.batches, before);
});

test('two questions in one turn wait together and answer independently', { timeout: 60000 }, async (t) => {
  const call = (text: string) => ({
    tool,
    args: {
      questions: [
        {
          text,
          selection: 'single',
          options: [{ label: 'Whole project' }, { label: 'Current module' }],
          recommended: [1],
        },
      ],
    },
  });
  const { app, request } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.content === 'Ask twice'
      ? { tools: [call('First batch'), call('Second batch')] }
      : 'Continued',
  );
  const ctx = app.runtime.ctx;
  const { id } = await ctx.harnessSessions.create();
  const execution = ctx.harnessConversation;
  const path = '/sessions/' + id + '/questions';
  execution.send(id, { message: 'Ask twice', origin: { source: 'user' } });
  const run = expectPresent(execution.currentRun(id), 'question Run');
  const batches = (
    await waitUntil(
      () => request(path),
      ({ body }) => body.batches.filter(({ state }: { state: string }) => state === 'waiting').length === 2,
    )
  ).body.batches;
  assert.equal(batches.length, 2);
  const [first, second] = batches;
  assert.notEqual(first.callId, second.callId);
  assert.equal(typeof first.deadline, 'number');
  assert.equal(typeof second.deadline, 'number');
  const answer = (batch: { runId: string; callId: string }) =>
    request(path, 'POST', { runId: batch.runId, callId: batch.callId, answers: [{ options: [1] }] });
  assert.equal((await answer(first)).status, 200);
  const afterFirst = (await request(path)).body.batches;
  assert.deepEqual(
    afterFirst.map(({ callId, state }: { callId: string; state: string }) => ({ callId, state })),
    [
      { callId: first.callId, state: 'answered' },
      { callId: second.callId, state: 'waiting' },
    ],
  );
  assert.equal(afterFirst[1].deadline, second.deadline);
  assert.equal((await answer(second)).status, 200);
  await run.result;
  assert.deepEqual(
    toolRecords(execution.history(id).timeline)
      .flatMap(({ content }) => {
        const part = content.content?.[0];
        return part?.type === 'text' ? [part.text] : [];
      })
      .sort(),
    [
      'Answers to your questions\n\nFirst batch\n- Current module',
      'Answers to your questions\n\nSecond batch\n- Current module',
    ],
  );
});

test('interrupt replaces the Run while a question is waiting', { timeout: 10000 }, async (t) => {
  const { app, request, mock } = await fixture(t, reply);
  const ctx = app.runtime.ctx;
  const { id } = await ctx.harnessSessions.create();
  const execution = ctx.harnessConversation;
  const path = '/sessions/' + id + '/questions';
  execution.send(id, { message: 'Ask', origin: { source: 'user' } });
  const run = expectPresent(execution.currentRun(id), 'question Run');
  await waitUntil(
    () => request(path),
    ({ body }) => body.batches?.[0]?.state === 'waiting',
  );
  execution.send(id, { message: 'Handle this now', mode: 'interrupt', origin: { source: 'user' } });
  await assert.rejects(run.result, /Interrupted by a new message/);
  await waitUntil(
    () => execution.info(id),
    (next) => next?.id !== run.id && next?.state === 'completed',
  );
  assert.match(JSON.stringify(mock.requests.at(-1)?.messages), /Handle this now/);
  assert.equal((await request(path)).body.batches[0].state, 'closed');
});

test(
  'pending questions survive Stop, branch changes and restart, and forks omit pending questions',
  { timeout: 20000 },
  async (t) => {
    const { app, request } = await fixture(t, reply);
    await app.runtime.configuration.update([{ id: 'questions', config: { waitSeconds: 20 } }]);
    const ctx = app.runtime.ctx;
    const sessions = ctx.harnessSessions;
    const execution = ctx.harnessConversation;
    const { id } = await sessions.create();
    const path = '/sessions/' + id + '/questions';
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const waiting = Promise.withResolvers<void>();
    const dispose = ctx.on('conversation/waiting-for-user-changed', (sessionId) => {
      if (sessionId === id) waiting.resolve();
    });
    execution.send(id, { message: 'Ask', origin: { source: 'user' } });
    const questionRun = expectPresent(execution.currentRun(id), 'question Run');
    await waiting.promise;
    dispose();
    const observed = (await request(path)).body.batches[0];
    assert.ok(observed?.state === 'waiting', 'the question tool reports that it is waiting for the user');
    const remaining = observed.deadline - Date.now();
    t.mock.timers.tick(remaining - 1);
    assert.equal((await request(path)).body.batches[0].state, 'waiting');
    t.mock.timers.tick(1);
    await questionRun.result;
    t.mock.timers.reset();
    const {
      body: {
        batches: [pending],
      },
    } = await request(path);
    assert.equal(pending.state, 'pending');
    assert.deepEqual(toolRecords(execution.history(id).timeline).at(-1)?.content.content, [
      { type: 'text', text: 'Pending. The user may answer later. Continue independent work while waiting.' },
    ]);
    const { runId, callId } = pending;
    const valid = {
      runId,
      callId,
      answers: [{ options: [], custom: 'Specific scope' }, { options: [0, 1] }],
    };
    const leafId = expectPresent(sessions.historyPosition(id)?.leafId, 'question branch');
    execution.selectBranch(id, { leafId: null, expectedLeafId: leafId });
    assert.equal((await request(path, 'POST', valid)).status, 409);
    assert.deepEqual((await request(path)).body.batches, []);
    execution.selectBranch(id, { leafId, expectedLeafId: null });
    const fork = await sessions.fork({ sessionId: id, entryId: leafId });
    const forkPath = '/sessions/' + fork.id + '/questions';
    assert.equal((await request(forkPath)).body.batches[0].state, 'closed');
    assert.equal((await request(forkPath, 'POST', valid)).status, 409);

    execution.send(id, { message: 'Ask', origin: { source: 'user' } });
    const stopped = expectPresent(execution.currentRun(id), 'second question Run');
    await waitUntil(
      () => request(path),
      ({ body }) =>
        body.batches?.some(
          (batch: { runId: string; state: string }) =>
            batch.runId === stopped.id && batch.state === 'waiting',
        ),
    );
    assert.equal((await request(path, 'POST', valid)).status, 200);
    assert.equal((await request(path)).body.batches[0].state, 'answered');
    assert.equal((await request(path, 'POST', valid)).status, 409);
    assert.deepEqual(execution.snapshot(id).queue, []);
    execution.stop(id, stopped.id);
    await assert.rejects(stopped.result);
    assert.deepEqual(
      (await request(path)).body.batches.map(({ state }: { state: string }) => state),
      ['answered', 'closed'],
    );
    execution.selectBranch(id, {
      leafId,
      expectedLeafId: expectPresent(sessions.historyPosition(id)?.leafId, 'closed branch'),
    });
    const unansweredLeaf = leafId;

    await app.runtime.stop();
    await app.runtime.start();
    const restarted = app.runtime.ctx;
    const web = restarted.harnessWeb;
    const url = 'http://127.0.0.1:' + (await web.listen(0)) + '/api' + path;
    const headers = { Authorization: 'Bearer ' + (await web.token()), 'Content-Type': 'application/json' };
    const getState = async () => (await (await fetch(url, { headers })).json()).batches[0].state;
    assert.equal(await getState(), 'pending');
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify(valid) })).status, 200);
    const restartedExecution = restarted.harnessConversation;
    await restartedExecution.currentRun(id)?.result;
    const answeredLeaf = expectPresent(
      restarted.harnessSessions.historyPosition(id)?.leafId,
      'answered branch',
    );
    assert.equal(await getState(), 'answered');
    restartedExecution.selectBranch(id, { leafId: unansweredLeaf, expectedLeafId: answeredLeaf });
    assert.equal(await getState(), 'pending');
    restartedExecution.selectBranch(id, { leafId: answeredLeaf, expectedLeafId: unansweredLeaf });
    assert.equal(await getState(), 'answered');
    await restarted.harnessSessions.delete([id]);
    assert.equal((await fetch(url, { headers })).status, 404);
  },
);

test('an unsettled Run recovers unanswered calls and answers committed before tool delivery', async (t) => {
  const { app, request } = await fixture(t);
  const { harnessSessions: sessions } = app.runtime.ctx;
  const { id } = await sessions.create();
  const runId = 'interrupted-run';
  const log = sessions.log(id);
  log.append({
    type: 'plugin-record',
    category: 'execution',
    namespace: 'runs/history',
    key: runId,
    data: {
      id: runId,
      sessionId: id,
      state: 'running',
      inputEntryId: null,
      sequence: 0,
      createdAt: new Date().toISOString(),
    },
  });
  log.append(
    messageRecord({
      runId,
      message: {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'recorded-call', name: tool, arguments: { questions } },
          { type: 'toolCall', id: 'answered-call', name: tool, arguments: { questions } },
        ],
        stopReason: 'toolUse',
        timestamp: Date.now(),
      },
    }),
  );
  log.append({
    type: 'plugin-record',
    namespace: 'questions/answer',
    data: { runId, callId: 'answered-call', reply: 'Committed before delivery' },
  });
  app.runtime.ctx.emit('harness/start');
  const { body } = await request('/sessions/' + id + '/questions');
  assert.deepEqual(body.batches, [
    { runId, callId: 'recorded-call', questions, state: 'pending' },
    { runId, callId: 'answered-call', questions, state: 'answered', reply: 'Committed before delivery' },
  ]);
});
