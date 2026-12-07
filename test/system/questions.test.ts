import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { modelContext, replaceContext } from '@mini-harness/conversation-execution/model-context';
import { runTool } from '@mini-harness/tools/execution';
import type { Answer, QuestionEvent, QuestionRequest } from '@mini-harness/questions/sdk/questions';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';
import { createMiniHarnessServer } from '../support/profile.ts';
import { writePlugin } from '../support/plugin-fixture.ts';
import { seedInboxPause, sendRun, toolRecords } from '../support/runs.ts';

const batch = [
  { id: 'single', text: 'Which approach?', selection: 'single', options: [{ label: 'A' }, { label: 'B' }] },
  {
    id: 'multiple',
    text: 'Which versions?',
    selection: 'multiple',
    options: [{ label: 'One' }, { label: 'Two' }],
  },
  { id: 'text', text: 'Anything else?', selection: 'single', options: [] },
];

const answers: Answer[] = [
  { questionId: 'single', selection: [], text: 'A third approach' },
  { questionId: 'multiple', selection: [0, 1], text: 'Plus the development version' },
  { questionId: 'text', skipped: true },
];

const ask = (args: Record<string, unknown> = {}) => ({
  tool: 'ask_user_question',
  args: { questions: batch, ...args },
});

test('blocking questions validate a whole batch, settle once and resume the original Run', async (t) => {
  const { app, request, mock } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'user' ? ask() : 'Continued',
  );
  const ctx = app.runtime.ctx;
  const {
    harnessSessions: sessions,
    harnessQuestions: questions,
    harnessConversationExecution: execution,
  } = ctx;
  const { id } = sessions.create();
  ctx.harnessConversationPermissions.set(id, 'readOnly');
  const child = sessions.create({ ownerId: id });
  const names = (id: string) => ctx.harnessTools.list({ resourceId: id }).map(({ name }) => name);
  assert.ok(names(id).includes('ask_user_question'));
  assert.ok(!names(child.id).includes('ask_user_question'));
  const run = async (message: string) => {
    const work = sendRun(ctx, id, message);
    void work.catch(() => {});
    const request = await waitUntil(() => questions.list(id).find(({ end }) => !end), Boolean);
    assert.ok(request);
    return { work, request };
  };
  const opening = await run('Ask');
  const { requestId, expiresAt, origin } = opening.request;
  const base = '/sessions/' + id + '/questions';
  const target = base + '/' + requestId;
  assert.equal(origin.entryId, execution.history(id).leafId);
  assert.equal((await request('/session-summaries?id=' + id)).body[0].waitingForUser, true);
  assert.equal((await request(base)).body[0].requestId, requestId);
  assert.doesNotMatch(JSON.stringify(mock.requests[0].tools), /"name":"shell"/);

  const active = execution.currentRun(id);
  assert.ok(active);
  const fork = await execution.fork(id, { sourceEntryId: origin.entryId, ownerId: null });
  assert.equal(execution.currentRun(id), active);
  assert.equal(active.signal.aborted, false);
  assert.equal(execution.history(id).leafId, origin.entryId);
  assert.deepEqual(questions.get(id, requestId), opening.request);
  assert.deepEqual(questions.list(fork.id), []);
  assert.deepEqual(execution.queue(fork.id), []);
  assert.equal(execution.info(fork.id), undefined);

  const opened = sessions.pluginRecords<QuestionEvent>(id, 'questions')[0];
  assert.equal(opened.data.type, 'question.opened');
  assert.ok(Math.abs(expiresAt - Date.parse(opened.timestamp) - 300000) <= 1000);
  const invalid = [{ ...answers[0], selection: [0] }, ...answers.slice(1)];
  assert.equal((await request(target + '/answer', 'POST', { answers: invalid })).status, 400);
  assert.equal((await request(target + '/answer', 'POST', { answers: [] })).status, 400);
  assert.equal(questions.get(id, requestId)?.end, undefined);
  const reply = await request(target + '/answer', 'POST', { answers });
  assert.deepEqual(reply.body, { type: 'question.answered', requestId, answers });
  assert.deepEqual((await request(target + '/decline', 'POST')).body, reply.body);
  assert.equal(await opening.work, 'Continued');
  const original = toolRecords(execution.history(id).timeline).find(
    ({ content }) => content.name === ask().tool,
  );
  const output = original?.content.content?.[0];
  assert.ok(output?.type === 'text');
  assert.deepEqual(JSON.parse(output.text), { requestId, status: 'answered', answers });

  const declined = await run('Ask again');
  const declinedId = declined.request.requestId;
  const declinedResult = await request(base + '/' + declinedId + '/decline', 'POST');
  assert.deepEqual(declinedResult.body, {
    type: 'question.closed',
    requestId: declinedId,
    reason: 'declined',
  });
  assert.equal(await declined.work, 'Continued');

  const timed = await run('Ask with an expired deadline');
  t.mock.timers.enable({ apis: ['Date'], now: timed.request.expiresAt });
  try {
    assert.deepEqual(questions.answer(id, timed.request.requestId, answers), {
      type: 'question.closed',
      requestId: timed.request.requestId,
      reason: 'timeout',
    });
  } finally {
    t.mock.timers.reset();
  }
  assert.equal(await timed.work, 'Continued');

  const stopped = await run('Ask before stop');
  const stoppedRun = execution.currentRun(id);
  assert.ok(stoppedRun && execution.stop(id, stoppedRun.id));
  await stopped.work.catch(() => {});
  assert.deepEqual(questions.get(id, stopped.request.requestId)?.end, {
    type: 'question.closed',
    requestId: stopped.request.requestId,
    reason: 'cancelled',
  });
  assert.deepEqual(
    sessions.pluginRecords<QuestionEvent>(id, 'questions').map(({ data }) => data.type),
    [
      'question.opened',
      'question.answered',
      'question.opened',
      'question.closed',
      'question.opened',
      'question.closed',
      'question.opened',
      'question.closed',
    ],
  );
});

test('non-blocking questions survive their Run, follow branch ancestry and close from a later Run', async (t) => {
  let toClose = '';
  const { app, mock } = await fixture(t, ({ messages }) => {
    const last = messages.at(-1);
    if (last?.content === 'Ask later') return ask({ mode: 'non_blocking' });
    if (last?.content === 'Close it') return { tool: 'close_question', args: { requestId: toClose } };
    return 'Continued';
  });
  const ctx = app.runtime.ctx;
  const {
    harnessQuestions: questions,
    harnessSessions: sessions,
    harnessConversationExecution: execution,
  } = ctx;
  const { id } = sessions.create();
  const latest = () => {
    const request = questions.list(id).at(-1);
    assert.ok(request);
    return request;
  };

  await sendRun(ctx, id, 'Ask later');
  const live = latest();
  assert.equal(live.end, undefined);
  const sourceLeaf = execution.history(id).leafId;
  const fork = await execution.fork(id, { sourceEntryId: sourceLeaf, ownerId: null });
  assert.deepEqual(questions.list(fork.id), []);
  assert.ok(
    toolRecords(execution.history(fork.id).timeline).some(({ content }) => content.name === ask().tool),
  );

  const log = sessions.log(id);
  replaceContext(
    log,
    {
      replacements: [
        {
          start: 0,
          deleteCount: modelContext(log).entries.length,
          insert: [
            {
              role: 'user',
              timestamp: Date.now(),
              content: [{ type: 'text', text: 'Summary of earlier conversation' }],
            },
          ],
        },
      ],
    },
    sourceLeaf,
  );
  const leafId = execution.history(id).leafId;
  assert.equal(questions.get(id, live.requestId)?.end, undefined);

  questions.answer(id, live.requestId, answers);
  const messageId = 'question:' + live.requestId;
  await waitUntil(() => execution.hasInbox(id, messageId), Boolean);
  await waitUntil(
    () => mock.requests,
    (requests) =>
      requests.some(({ messages }) => {
        const payload = JSON.stringify(messages);
        return (
          payload.includes('A third approach') &&
          payload.includes('Which versions?') &&
          payload.includes('selectedOptions')
        );
      }),
  );
  assert.equal(await sendRun(ctx, id, 'Ask later'), 'Continued');
  toClose = latest().requestId;
  assert.equal(await sendRun(ctx, id, 'Close it'), 'Continued');
  assert.deepEqual(latest().end, { type: 'question.closed', requestId: toClose, reason: 'model' });
  assert.ok(!execution.hasInbox(id, 'question:' + toClose));

  await sendRun(ctx, id, 'Ask later');
  const branch = latest();
  const branchLeaf = execution.history(id).leafId;
  execution.selectBranch(id, { leafId, expectedLeafId: branchLeaf });
  assert.deepEqual(latest().end, {
    type: 'question.closed',
    requestId: branch.requestId,
    reason: 'branch_changed',
  });
  execution.selectBranch(id, { leafId: branchLeaf, expectedLeafId: leafId });
  assert.ok(latest().end);

  await sendRun(ctx, id, 'Ask later');
  const revised = latest();
  const history = execution.history(id);
  const run = execution.info(id);
  assert.ok(run?.inputEntryId && history.leafId);
  await execution.reviseAndStart(id, {
    sourceEntryId: run.inputEntryId,
    expectedLeafId: history.leafId,
    message: 'Revised prompt',
  });
  assert.deepEqual(latest().end, {
    type: 'question.closed',
    requestId: revised.requestId,
    reason: 'branch_changed',
  });
});

test('startup rebuilds deadlines and recovers a durable answer missing from Inbox exactly once', async (t) => {
  const mock = await createMockProvider(({ messages }) => {
    const last = messages.at(-1)?.content;
    if (last === 'Ask later') return ask({ mode: 'non_blocking' });
    if (last === 'Ask now') return ask();
    return 'Continued';
  });
  const { root, paths } = createFixturePaths(mock.url);
  let app = await createMiniHarnessServer(paths);
  t.after(async () => {
    await app.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const first = app.runtime.ctx;
  const queued = first.harnessSessions.create().id;
  await sendRun(first, queued, 'Ask later');
  await sendRun(first, queued, 'Ask later');
  const [answered, pending] = first.harnessQuestions.list(queued);
  seedInboxPause(first.harnessSessions.log(queued));
  for (let index = 0; index < 16; index++)
    first.harnessConversationExecution.send(queued, {
      messageId: 'queued-' + index,
      message: 'Existing input',
    });
  first.harnessQuestions.answer(queued, answered.requestId, answers);
  const messageId = 'question:' + answered.requestId;
  assert.equal(first.harnessConversationExecution.hasInbox(queued, messageId), false);

  const blocked = first.harnessSessions.create().id;
  const work = sendRun(first, blocked, 'Ask now');
  void work.catch(() => {});
  await waitUntil(
    () => first.harnessQuestions.list(blocked),
    (requests) => requests.length === 1,
  );
  await app.close();

  app = await createMiniHarnessServer(paths);
  const second = app.runtime.ctx;
  const [interrupted] = second.harnessQuestions.list(blocked);
  assert.deepEqual(interrupted.end, {
    type: 'question.closed',
    requestId: interrupted.requestId,
    reason: 'interrupted',
  });
  assert.deepEqual(second.harnessQuestions.get(queued, pending.requestId), pending);
  assert.equal(second.harnessConversationExecution.currentRun(queued), undefined);
  await second.harnessConversationExecution.cancelQueue(queued, 'queued-0');
  await waitUntil(() => second.harnessConversationExecution.hasInbox(queued, messageId), Boolean);
  assert.equal(second.harnessConversationExecution.currentRun(queued), undefined);

  await app.close();
  app = await createMiniHarnessServer(paths);
  const { harnessConversationExecution: execution, harnessQuestions: restored } = app.runtime.ctx;
  assert.deepEqual(restored.get(queued, answered.requestId)?.end, {
    type: 'question.answered',
    requestId: answered.requestId,
    answers,
  });
  assert.equal(execution.queue(queued).filter(({ id }) => id === messageId).length, 1);
  assert.equal(execution.currentRun(queued), undefined);
});

test('a replacement plugin can ask from a child while Sessions and Questions own the records', async (t) => {
  const { app } = await fixture(t, ({ messages }) =>
    messages.at(-1)?.role === 'user' ? ask({ mode: 'non_blocking' }) : 'Continued',
  );
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessQuestions: questions } = ctx;
  const { paths } = app.runtime;
  writePlugin(
    paths.plugins,
    'replacement-question',
    {},
    `
    export const inject = ['harnessQuestions', 'harnessSessions', 'harnessTools'];
    export function apply(ctx) {
      ctx.effect(() => ctx.harnessTools.register({
        name: 'replacement_question',
        visible: (id) => Boolean(ctx.harnessSessions.get(id)?.ownerId),
        resolve: (id) => ({
          name: 'replacement_question',
          description: 'Ask the parent conversation.',
          parameters: { type: 'object' },
          async execute() {
            const pending = ctx.harnessQuestions.open({
              presentation: ctx.harnessSessions.get(id).ownerId,
              origin: { sessionId: id, entryId: null },
              timeout: 300,
              questions: [{ id: 'child', text: 'Message from child', selection: 'single', options: [] }],
            });
            return { state: 'finished', content: [{ type: 'text', text: pending.requestId }] };
          },
        }),
      }));
    }
  `,
  );
  const root = sessions.create();
  await sendRun(ctx, root.id, 'Ask later');
  const pending = questions.list(root.id)[0];
  await app.runtime.configuration.update({
    plugins: [
      { id: 'question-tools', disabled: true },
      { id: 'replacement-question', module: join(paths.plugins, 'replacement-question', 'plugin.js') },
    ],
  });
  assert.deepEqual(questions.get(root.id, pending.requestId)?.end, {
    type: 'question.closed',
    requestId: pending.requestId,
    reason: 'plugin_disabled',
  });
  const child = sessions.create({ ownerId: root.id });
  const tool = ctx.harnessTools
    .list({ resourceId: child.id })
    .find(({ name }) => name === 'replacement_question');
  assert.ok(tool);
  const result = await runTool(tool, 'child-call', {});
  assert.equal(result.state, 'finished');
  const [replacement] = questions.list(root.id).filter(({ end }) => !end);
  assert.deepEqual(replacement.origin, { sessionId: child.id, entryId: null });
  assert.deepEqual(questions.list(child.id), []);

  const reloaded = () => ctx.harnessQuestions as typeof questions;
  const abort = new AbortController();
  const waiting = reloaded().wait(root.id, replacement.requestId, abort.signal);
  abort.abort(new Error('Stop waiting'));
  await assert.rejects(waiting, /Stop waiting/);
  assert.equal(reloaded().get(root.id, replacement.requestId)?.end, undefined);
  await app.runtime.configuration.update({ plugins: [{ id: 'questions', disabled: true }] });
  await app.runtime.configuration.update({ plugins: [{ id: 'questions', disabled: false }] });
  const recovered = reloaded().get(root.id, replacement.requestId);
  assert.deepEqual(recovered?.end, {
    type: 'question.closed',
    requestId: replacement.requestId,
    reason: 'plugin_disabled',
  });

  await runTool(
    ctx.harnessTools.list({ resourceId: child.id }).find(({ name }) => name === 'replacement_question')!,
    'delete-call',
    {},
  );
  const [deleting] = reloaded()
    .list(root.id)
    .filter((request: QuestionRequest) => !request.end);
  assert.ok(deleting);
  const outstanding = reloaded().wait(root.id, deleting.requestId, new AbortController().signal);
  const rejected = assert.rejects(outstanding, /Conversation was deleted/);
  await sessions.delete([root.id]);
  await rejected;
});
