import test from 'node:test';
import assert from 'node:assert/strict';

import { fixture } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPUCIhigAEmBiSAmwMAKdYA2gR3lpgAAAAASUVORK5CYII=';

test('conversation edits branch the native session instead of appending and enforces the active leaf', async (t) => {
  const { request, finish, app, base, headers } = await fixture(
    t,
    ({ messages }) => 'Reply to ' + messages.filter((item) => item.role === 'user').at(-1)?.content,
  );
  const session = (await request('/sessions', 'POST', {})).body;
  const send = async (message: string) => {
    const { body: history } = await request('/sessions/' + session.id + '/history');
    const started = await request('/sessions/' + session.id + '/runs', 'POST', {
      message,
      target: { leafId: history.leafId },
    });
    assert.equal(started.status, 202);
    const done = await finish(session.id);
    assert.equal(done.body.run.state, 'completed');
  };
  await send('Original first');
  await send('Original second');
  const before = (await request('/sessions/' + session.id + '/history')).body;
  const textOf = (message: any) =>
    message.content
      .filter((block: any) => block.type === 'text')
      .map((block: any) => block.text)
      .join('\n');
  const first = before.timeline.find(
    (message: { role: string; content: unknown; id?: string }) =>
      message.role === 'user' && textOf(message) === 'Original first',
  );
  assert.ok(first?.id, 'Session Log identity must be present on persisted user messages');
  assert.ok(before.leafId, 'API must expose current branch leaf');
  const { harnessConversationExecution: execution } = app.runtime.ctx;
  const beforeProjection = execution.history(session.id)!;
  const invalid = [
    { message: 'Invalid model', model: { provider: 'unknown-provider', id: 'unknown-model' } },
    {
      message: 'Image on a text model',
      attachments: [{ name: 'picture.png', mimeType: 'image/png', data: png }],
    },
    { message: '/skill:missing-skill' },
    { message: 'Unsupported reasoning', thinkingLevel: 'high' },
  ];
  for (const input of invalid) {
    const result = await request('/sessions/' + session.id + '/revise', 'POST', {
      sourceEntryId: first.id,
      expectedLeafId: beforeProjection.leafId,
      ...input,
    });
    if (result.status === 200) assert.equal((await finish(session.id)).body.run.state, 'failed');
    else assert.equal(result.status, 400, JSON.stringify(result.body));
    const unchanged = execution.history(session.id)!;
    assert.equal(
      unchanged.leafId,
      beforeProjection.leafId,
      'Rejected input must not move the selected branch',
    );
    assert.deepEqual(
      unchanged.timeline.filter((entry) => entry.type !== 'termination'),
      beforeProjection.timeline,
    );
    if (result.status === 200) assert.equal(unchanged.timeline.at(-1)?.type, 'termination');
    assert.deepEqual(unchanged.model, beforeProjection.model);
    assert.equal(unchanged.thinkingLevel, beforeProjection.thinkingLevel);
  }
  const log = app.runtime.ctx.harnessSessions.log(session.id);
  const priorRun = before.run;
  log.append({
    type: 'plugin-record',
    namespace: 'runs/history',
    category: 'execution',
    key: 'settled:discarded-run',
    data: { ...priorRun, id: 'discarded-run', state: 'cancelled' },
  });
  assert.equal(execution.history(session.id, before.leafId)?.timeline.at(-1)?.id, 'discarded-run');
  const revision = await request('/sessions/' + session.id + '/revise', 'POST', {
    sourceEntryId: first.id,
    expectedLeafId: before.leafId,
    message: 'Revised first',
  });
  assert.equal(revision.status, 200, JSON.stringify(revision.body));
  assert.ok(revision.body.inputEntryId, 'Revision receipt must acknowledge the committed input');
  const replay = await fetch(base + '/api/sessions/' + session.id + '/events?run=' + revision.body.id, {
    headers,
  });
  assert.equal(replay.status, 200);
  const snapshot = JSON.parse(expectPresent((await replay.text()).trim().split('\n')[0], 'replay snapshot'));
  assert.equal(snapshot.type, 'snapshot');
  assert.match(JSON.stringify(snapshot.timeline), /Revised first/);
  assert.doesNotMatch(JSON.stringify(snapshot.timeline), /Original (first|second)/);
  const finished = await finish(session.id);
  assert.equal(finished.body.run.state, 'completed');
  const after = (await request('/sessions/' + session.id + '/history')).body;
  assert.ok(
    after.timeline.some(
      (message: { role: string; content: unknown }) =>
        message.role === 'user' && textOf(message) === 'Revised first',
    ),
  );
  assert.equal(
    after.timeline.some(
      (message: { role: string; content: unknown }) =>
        message.role === 'user' && textOf(message) === 'Original first',
    ),
    false,
  );
  assert.equal(
    after.timeline.some(
      (message: { role: string; content: unknown }) =>
        message.role === 'user' && textOf(message) === 'Original second',
    ),
    false,
  );
  assert.notEqual(after.leafId, before.leafId);
  assert.equal(
    after.timeline.some(({ type }: { type: string }) => type === 'termination'),
    false,
  );
  assert.deepEqual(
    after.timeline.map(({ runId }: { runId?: string }) => runId),
    [undefined, after.run.id],
  );
  assert.equal(execution.history(session.id, before.leafId)?.timeline.at(-1)?.id, 'discarded-run');
  for (const [target, status] of [
    [undefined, 400],
    [{ leafId: before.leafId }, 409],
    [{ runId: after.run.id }, 409],
    [{ leafId: after.leafId, runId: after.run.id }, 400],
  ] as const) {
    const rejected = await request('/sessions/' + session.id + '/runs', 'POST', {
      message: 'Stale or invalid input',
      target,
    });
    assert.equal(rejected.status, status);
  }
  assert.equal(execution.history(session.id).leafId, after.leafId);
  assert.deepEqual(execution.queue(session.id), []);
  const exportFile = expectPresent(
    app.runtime.ctx.harnessSessions.export([session.id])[0],
    'exported session',
  ).log;
  for (const message of ['Original first', 'Original second', 'Revised first'])
    assert.ok(exportFile.includes(message));
  assert.equal(
    (
      await request('/sessions/' + session.id + '/revise', 'POST', {
        sourceEntryId: first.id,
        expectedLeafId: before.leafId,
        message: 'Stale overwrite',
      })
    ).status,
    409,
  );
});
