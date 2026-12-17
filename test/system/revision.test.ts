import { exportHistory } from '@mini-harness/sessions/jsonl';
import { uploadClient } from '../support/uploads.ts';
import { readEventsUntil } from '../support/runs.ts';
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
  const first = before.timeline.find(
    (message: { role: string; text: string; id?: string }) =>
      message.role === 'user' && message.text === 'Original first',
  );
  assert.ok(first?.id, 'Session Log identity must be present on persisted user messages');
  assert.ok(before.leafId, 'API must expose current branch leaf');
  const { harnessConversation: execution } = app.runtime.ctx;
  const beforeProjection = execution.history(session.id)!;
  const uploads = uploadClient({ base, headers });
  const { draftId, references } = await uploads.attach(
    { workspaceId: session.workspaceId, sessionId: session.id, sourceEntryId: first.id },
    [{ name: 'picture.png', mimeType: 'image/png', bytes: Buffer.from(png, 'base64') }],
  );
  const invalid = [
    { message: 'Invalid model', model: { provider: 'unknown-provider', id: 'unknown-model' } },
    {
      message: 'Image on a text model',
      draftId,
      references,
    },
    { message: '/skill:missing-skill' },
    { message: 'Unsupported reasoning', thinkingLevel: 'high' },
  ];
  let acceptedFailures = 0;
  for (const input of invalid) {
    const result = await request(
      '/sessions/' + session.id + '/revise',
      'POST',
      {
        sourceEntryId: first.id,
        expectedLeafId: beforeProjection.leafId,
        ...input,
      },
      uploads.credential,
    );
    assert.equal(result.status, input.message.startsWith('/skill:') ? 202 : 400, JSON.stringify(result.body));
    if (result.status === 202) {
      acceptedFailures++;
      assert.equal((await finish(session.id)).body.run.state, 'failed');
    }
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
    if (result.status === 202) assert.equal(unchanged.timeline.at(-1)?.type, 'termination');
    assert.deepEqual(unchanged.selection, beforeProjection.selection);
  }
  const log = app.runtime.ctx.harnessSessions.log(session.id);
  const priorRun = before.run;
  log.append({
    type: 'plugin-record',
    namespace: 'runs/history',
    category: 'execution',
    key: 'discarded-run',
    data: { ...priorRun, id: 'discarded-run', state: 'cancelled' },
  });
  assert.equal(execution.history(session.id, before.leafId)?.timeline.at(-1)?.id, 'discarded-run');
  const revision = await request('/sessions/' + session.id + '/revise', 'POST', {
    sourceEntryId: first.id,
    expectedLeafId: before.leafId,
    message: 'Revised first',
  });
  assert.equal(revision.status, 202, JSON.stringify(revision.body));
  assert.ok(revision.body.messageId, 'Revision receipt acknowledges durable message acceptance');
  const finished = await finish(session.id);
  assert.equal(finished.body.run.state, 'completed');
  const replay = await fetch(base + '/api/sessions/' + session.id + '/events', {
    headers,
  });
  assert.equal(replay.status, 200);
  const snapshot = expectPresent(
    (await readEventsUntil(replay, (event) => event.type === 'snapshot'))[0],
    'replay snapshot',
  );
  assert.ok(snapshot.type === 'snapshot');
  assert.match(JSON.stringify(snapshot.timeline), /Revised first/);
  assert.doesNotMatch(JSON.stringify(snapshot.timeline), /Original (first|second)/);
  const after = (await request('/sessions/' + session.id + '/history')).body;
  assert.ok(
    after.timeline.some(
      (message: { role: string; text: string }) =>
        message.role === 'user' && message.text === 'Revised first',
    ),
  );
  assert.equal(
    after.timeline.some(
      (message: { role: string; text: string }) =>
        message.role === 'user' && message.text === 'Original first',
    ),
    false,
  );
  assert.equal(
    after.timeline.some(
      (message: { role: string; text: string }) =>
        message.role === 'user' && message.text === 'Original second',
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
    [after.run.id, after.run.id],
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
  assert.equal(execution.snapshot(session.id).inputs.length, acceptedFailures);
  assert.ok(execution.snapshot(session.id).inputs.every(({ state }) => state === 'failed'));
  const exported = expectPresent(app.runtime.ctx.harnessSessions.export([session.id])[0], 'exported session');
  const exportFile = exportHistory(exported.record, exported.log.entries());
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
