import { savedInput } from '../support/uploads.ts';
import { modelMessages } from '@mini-harness/conversation/model-context';
import { SessionCommitError } from '@mini-harness/sessions/persistence';
import { sessionEvent } from '@mini-harness/conversation';
import {
  historicalMessage,
  toolRecords,
  conversationHistory,
  sendRun,
  activeRunCount,
  seedInbox,
  seedRunningRun,
  readEventsUntil,
} from '../support/runs.ts';
import { isViewMessage } from '@mini-harness/conversation/message';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fixture, waitUntil, editConfiguration } from '../support/api-fixture.ts';
import { createMiniHarnessServer } from '../support/profile.ts';
import { createSessionReducer, type SessionEvent } from '@mini-harness/conversation/stream';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';

function sessionLogFile(home: string, id: string) {
  const entry = expectPresent(
    readdirSync(join(home, 'sessions'), { recursive: true, withFileTypes: true }).find(
      (file) => file.isFile() && file.name === id + '.jsonl',
    ),
    'persisted session log',
  );
  return join(entry.parentPath, entry.name);
}

function gate() {
  let release: () => void;
  const promise = new Promise<void>((done) => {
    release = done;
  });
  return { promise, release: () => release() };
}

test(
  'HTTP disconnect keeps the native run alive and reconnect replays from a cursor',
  { timeout: 15000 },
  async (t) => {
    const entered = gate(),
      held = gate();
    const mock = await createMockProvider(async () => {
      entered.release();
      await held.promise;
      return 'Reconnected response';
    });
    const { root, paths } = createFixturePaths(mock.url);
    const app = await createMiniHarnessServer(paths);
    t.after(async () => {
      held.release();
      await app.close();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const port = await app.listen(0);
    const base = 'http://127.0.0.1:' + port;
    const headers = { Authorization: 'Bearer ' + app.token, 'Content-Type': 'application/json' };
    const item = await app.runtime.ctx.harnessSessions.create();
    const controller = new AbortController();
    const start = await fetch(base + '/api/sessions/' + item.id + '/runs', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: 'Keep working',
        messageId: 'reconnect-input',
        target: { leafId: null },
      }),
    });
    assert.equal(start.status, 202);
    assert.deepEqual(await start.json(), { messageId: 'reconnect-input' });
    const {
      run: { id: runId },
    } = await (await fetch(base + '/api/sessions/' + item.id + '/history', { headers })).json();
    const response = await fetch(base + '/api/sessions/' + item.id + '/events', {
      headers,
      signal: controller.signal,
    });
    assert.equal(response.status, 200);
    await entered.promise;
    assert.ok(response.body);
    const reader = response.body.getReader();
    const first = new TextDecoder()
      .decode((await reader.read()).value)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const firstEvent = first.at(-1);
    assert.ok(firstEvent);
    const cursor = firstEvent.sequence;
    controller.abort();
    await reader.cancel().catch(() => {});
    assert.equal(Boolean(app.runtime.ctx.harnessConversation.currentRun(item.id)), true);
    const status = await (await fetch(base + '/api/sessions/' + item.id + '/history', { headers })).json();
    assert.equal(status.run.state, 'running');
    const { harnessConversation: execution } = app.runtime.ctx;
    const pending = execution.currentRun(item.id)?.result;
    const observed: SessionEvent[] = [];
    const current = execution.snapshot(item.id);
    const detach = execution.watch(item.id, current.sequence, current.epoch, (event) => observed.push(event));
    const record = app.runtime.ctx.harnessSessions.log(item.id).append({
      type: 'plugin-record',
      namespace: 'plugin:fixture',
      data: 'private record',
    });
    const selectRoute = base + '/api/sessions/' + item.id + '/branches/select';
    assert.equal(
      (
        await fetch(selectRoute, {
          method: 'POST',
          headers,
          body: JSON.stringify({ leafId: null, expectedLeafId: record.id }),
        })
      ).status,
      409,
    );
    const branch = observed.find((event) => event.type === 'branch');
    assert.equal(branch?.leafId, record.id);
    assert.deepEqual(branch?.entries, []);
    const owner = { pluginId: 'fixture', instanceId: 'fixture' };
    const committed = app.runtime.ctx.harnessSessions.log(item.id).append({
      type: 'plugin-record',
      namespace: 'plugin:fixture',
      data: { text: 'Committed' },
      displays: ['live-a', 'live-b'].map((id) => ({
        owner,
        id,
        kind: 'note',
        title: id,
        source: ['data', 'text'],
      })),
    });
    const published = observed.find((event) => event.type === 'branch' && event.leafId === committed.id);
    assert.ok(published?.type === 'branch');
    assert.deepEqual(
      published.entries
        .filter((entry) => entry.type === 'record')
        .map(({ id, content, runId }) => ({ id, content, runId })),
      [
        { id: 'live-a', content: 'Committed', runId },
        { id: 'live-b', content: 'Committed', runId },
      ],
    );
    const fork = await app.runtime.ctx.harnessSessions.fork({ sessionId: item.id, entryId: committed.id });
    const forked = execution.history(fork.id);
    assert.equal(forked.leafId, committed.id);
    assert.deepEqual(
      forked.timeline.filter(({ type }) => type === 'record'),
      published.entries,
    );
    assert.equal(execution.info(fork.id), undefined);
    detach();
    const replay = fetch(
      base + '/api/sessions/' + item.id + '/events?epoch=' + firstEvent.epoch + '&after=' + cursor,
      { headers },
    );
    held.release();
    await pending;
    const events = await readEventsUntil(
      await replay,
      (event) => event.type === 'run' && event.run?.state === 'completed',
    );
    assert.ok(events.every((event) => event.sequence > cursor));
    assert.ok(
      events.some(
        (event) => (event.type === 'run' || event.type === 'snapshot') && event.run?.state === 'completed',
      ),
    );
    const finishedRun = app.runtime.ctx.harnessConversation.info(item.id);
    assert.ok(finishedRun);
    assert.equal(finishedRun.state, 'completed');
    const durable = readFileSync(sessionLogFile(paths.home, item.id), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const persistedRun = durable
      .filter((entry) => entry.type === 'plugin-record' && entry.namespace === 'runs/history')
      .at(-1);
    assert.ok(persistedRun);
    assert.equal(persistedRun.data.state, 'completed');
    assert.equal(persistedRun.data.id, finishedRun.id);
    assert.equal(persistedRun.data.result, undefined);
  },
);

test(
  'incomplete history is completed for the model without rewriting the transcript',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const held = gate();
    const mock = await createMockProvider(async ({ messages }) => {
      assert.ok(
        messages.some(
          ({ role, content }) =>
            role === 'tool' && content.includes('Tool result unavailable in this history.'),
        ),
      );
      entered.release();
      await held.promise;
      return 'Recovered';
    });
    const { root, paths } = createFixturePaths(mock.url);
    const app = await createMiniHarnessServer(paths);
    t.after(async () => {
      held.release();
      await app.close();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const { harnessSessions: sessions, harnessConversation: execution } = app.runtime.ctx;
    const { id } = await sessions.create();
    let executions = 0;
    app.runtime.ctx.harnessTools.register({
      name: 'write_once',
      access: 'normal',
      description: 'Record a side effect',
      parameters: { type: 'object' },
      async execute() {
        executions++;
        return { state: 'finished', content: [] };
      },
    });
    sessions.log(id).append(
      historicalMessage({
        runId: 'earlier-run',
        message: {
          role: 'assistant',
          timestamp: 1,
          stopReason: 'toolUse',
          content: [
            {
              type: 'toolCall',
              id: 'interrupted-call',
              name: 'write_once',
              arguments: { path: 'fixture.txt' },
            },
          ],
        },
      }),
    );
    const baseline = execution.snapshot(id);
    execution.send(id, { message: 'Continue' });
    const run = expectPresent(execution.currentRun(id), 'new run');
    const events: SessionEvent[] = [];
    const inputIdentities: { leafId: string; inputEntryId?: string | null }[] = [];
    const detach = execution.watch(id, baseline.sequence, baseline.epoch, (event) => {
      if (
        event.type === 'branch' &&
        event.entries.some((entry) => entry.type === 'message' && entry.role === 'user')
      ) {
        inputIdentities.push({
          leafId: event.leafId,
          inputEntryId: expectPresent(execution.info(id), 'running execution').inputEntryId,
        });
      }
      events.push(event);
    });
    await entered.promise;
    detach();
    assert.equal(executions, 0);
    assert.equal(inputIdentities.length, 1);
    const [input] = inputIdentities;
    assert.ok(input);
    assert.equal(input.inputEntryId, input.leafId);
    const entries = events.flatMap((event) => (event.type === 'branch' ? event.entries : []));
    assert.deepEqual(
      entries.map((entry) =>
        entry.type === 'record' ? entry.kind : entry.type === 'message' ? entry.role : entry.type,
      ),
      ['user'],
    );
    assert.deepEqual(toolRecords(execution.history(id).timeline), []);
    const outsider = sessions.log(id).append(
      historicalMessage({
        runId: 'earlier-run',
        message: { role: 'assistant', timestamp: 2, stopReason: 'stop', content: [] },
      }),
    );
    assert.equal(execution.info(id)?.assistantEntryId, undefined);
    const current = execution.snapshot(id);
    const log = sessions.log.bind(sessions);
    let failProjection = true;
    const fault = t.mock.method(sessions, 'log', (sessionId: string) => {
      if (sessionId === id && failProjection) {
        failProjection = false;
        throw new Error('Fixture projection failure');
      }
      return log(sessionId);
    });
    let closed = false;
    execution.watch(
      id,
      current.sequence,
      current.epoch,
      () => {},
      () => {
        closed = true;
      },
    );
    held.release();
    try {
      await run.result;
    } finally {
      fault.mock.restore();
    }
    assert.equal(closed, false);
    assert.equal(failProjection, false);
    const result = expectPresent(execution.result(id, run.id), 'settled run');
    assert.equal(result.answer, 'Recovered');
    assert.notEqual(result.run.assistantEntryId, outsider.id);
    const outsideMessage = execution
      .history(id)
      ?.timeline.filter(isViewMessage)
      .find(({ id }) => id === outsider.id);
    assert.ok(outsideMessage?.role === 'assistant');
    assert.equal(outsideMessage.runId, 'earlier-run');
  },
);

test(
  'independent roots run concurrently and deleting a running tree cancels all descendants',
  { timeout: 15000 },
  async (t) => {
    const held = gate();
    const entered = gate();
    let requests = 0;
    const mock = await createMockProvider(async () => {
      if (++requests === 2) entered.release();
      await held.promise;
      return 'Done';
    });
    const { root, paths } = createFixturePaths(mock.url);
    const app = await createMiniHarnessServer(paths);
    t.after(async () => {
      held.release();
      await app.close();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const parent = await app.runtime.ctx.harnessSessions.create(),
      other = await app.runtime.ctx.harnessSessions.create();
    const first = sendRun(app.runtime.ctx, parent.id, 'Root one');
    const cancelled = assert.rejects(first, /cancelled/);
    const second = sendRun(app.runtime.ctx, other.id, 'Root two');
    await entered.promise;
    assert.equal(activeRunCount(app.runtime.ctx), 2);
    const queued = app.runtime.ctx.harnessConversation.send(parent.id, {
      message: 'After the first run',
      mode: 'queue',
    });
    assert.equal(app.runtime.ctx.harnessConversation.snapshot(parent.id).inputs.at(-1)?.id, queued);
    const child = await app.runtime.ctx.harnessSessions.create({ ownerId: parent.id });
    const childWork = sendRun(app.runtime.ctx, child.id, 'Child');
    const childCancelled = assert.rejects(childWork, /cancelled/);
    const deleted = await app.runtime.ctx.harnessSessions.delete([parent.id]);
    await Promise.all([cancelled, childCancelled]);
    assert.deepEqual(new Set(deleted), new Set([parent.id, child.id]));
    assert.equal(app.runtime.ctx.harnessSessions.get(parent.id), undefined);
    assert.equal(Boolean(app.runtime.ctx.harnessConversation.currentRun(other.id)), true);
    held.release();
    assert.equal(await second, 'Done');
    assert.equal(activeRunCount(app.runtime.ctx), 0);
  },
);

test('the configured sending mode applies when a user submission omits its mode', async (t) => {
  const entered = gate();
  const held = gate();
  const { request } = await fixture(t, async () => {
    entered.release();
    await held.promise;
    return 'Done';
  });
  try {
    const settings = await editConfiguration(request, 'sending-mode', { messageMode: 'queue' });
    assert.equal(settings.status, 200);
    const { body: session } = await request('/sessions', 'POST', {});
    const runs = '/sessions/' + session.id + '/runs';
    assert.equal(
      (await request(runs, 'POST', { message: 'Start a run', target: { leafId: null } })).status,
      202,
    );
    await entered.promise;
    const {
      body: { run },
    } = await request('/sessions/' + session.id + '/history');
    const next = await request(runs, 'POST', {
      message: 'Wait for the active run',
      target: { runId: run.id },
    });
    assert.equal(next.status, 202);
    const {
      body: { inputs },
    } = await request('/sessions/' + session.id + '/history');
    const queued = inputs.find(({ id }: { id: string }) => id === next.body.messageId);
    assert.equal(queued?.mode, 'queue');
    assert.equal((await editConfiguration(request, 'sending-mode', { messageMode: 'steer' })).status, 200);
    const steer = await request(runs, 'POST', { message: 'Steering input', target: { runId: run.id } });
    assert.equal(steer.status, 202);
    const endpoint = '/sessions/' + session.id + '/queue';
    const remaining = await request(endpoint, 'DELETE');
    assert.deepEqual(
      remaining.body.map(({ id }: { id: string }) => id),
      [steer.body.messageId],
    );
    const pending = (await request('/sessions/' + session.id + '/history')).body.inputs;
    assert.deepEqual(
      pending.map(({ id, text }: { id: string; text: string }) => ({ id, text })),
      [{ id: steer.body.messageId, text: 'Steering input' }],
    );
    assert.equal(
      (await request('/sessions/' + session.id + '/tasks/' + run.id + '/cancel', 'POST', {})).status,
      200,
    );
    const stopped = (await request('/sessions/' + session.id + '/history')).body;
    assert.deepEqual(stopped.inputs, []);
  } finally {
    held.release();
  }
});

test('startup durably interrupts runs and delivers pending inbox messages', async (t) => {
  const {
    app: { runtime },
    mock,
  } = await fixture(t);
  const registry = runtime.ctx.harnessSessions;
  const parent = await registry.create(),
    child = await registry.create({ ownerId: parent.id });
  seedRunningRun(registry.log(child.id), child.id);
  seedInbox(registry.log(child.id), { id: 'steer', mode: 'steer', text: 'Old instruction' });
  seedInbox(registry.log(child.id), { id: 'follow', mode: 'queue', text: 'Recovered follow-up' });
  await runtime.stop();
  await runtime.start();
  assert.equal(await sendRun(runtime.ctx, child.id, 'New manual input'), 'Mock response');
  const prompts = mock.requests.map(({ messages }) => {
    const content = (messages as { role: string; content: string | { text: string }[] }[]).at(-1)?.content;
    return Array.isArray(content) ? content.map(({ text }) => text).join('') : content;
  });
  assert.deepEqual(
    prompts.filter((prompt) => !prompt?.startsWith('[agent ')),
    ['Old instruction', 'Recovered follow-up', 'New manual input'],
  );
  assert.deepEqual(
    runtime.ctx.harnessConversation
      .history(child.id, null)!
      .timeline.flatMap((entry) => (entry.type === 'termination' ? [[entry.id, entry.state]] : [])),
    [['fixture-run', 'interrupted']],
  );
  assert.equal(
    runtime.ctx.harnessConversation.history(child.id).timeline.some(({ id }) => id === 'fixture-run'),
    false,
  );
  assert.deepEqual(
    runtime.ctx.harnessConversation.snapshot(child.id).inputs.map(({ id, state }) => [id, state]),
    [],
  );
});

test('a Session subscription spans runs and Profile refreshes, then resets after replay eviction', async (t) => {
  const { app, request } = await fixture(t);
  const ctx = app.runtime.ctx;
  const execution = ctx.harnessConversation;
  const { id } = await ctx.harnessSessions.create();
  await sendRun(ctx, id, 'First');
  const others = await Promise.all(Array.from({ length: 34 }, () => ctx.harnessSessions.create()));
  const events: SessionEvent[] = [];
  let mirror = execution.snapshot(id);
  const apply = createSessionReducer(mirror);
  let closed = false;
  const stop = execution.watch(
    id,
    0,
    undefined,
    (event) => {
      events.push(event);
      const before = mirror.inputs;
      mirror = apply(event);
      if (event.type === 'branch') {
        for (const entry of event.entries) {
          if (entry.type !== 'message' || entry.role !== 'user' || !entry.messageId) continue;
          assert.ok(before.some(({ id }) => id === entry.messageId));
          assert.ok(event.inputs, 'delivery must publish the Inbox change in the branch event');
          assert.ok(!mirror.inputs.some(({ id }) => id === entry.messageId));
          assert.ok(mirror.timeline.includes(entry));
        }
      }
      if (event.type === 'snapshot') for (const other of others) execution.snapshot(other.id);
    },
    () => {
      closed = true;
    },
  );
  t.after(stop);
  const first = events[0];
  assert.ok(first?.type === 'snapshot');
  assert.ok(first.timeline.filter(isViewMessage).some(({ role }) => role === 'assistant'));
  await sendRun(ctx, id, 'Second');
  assert.equal(closed, false);
  assert.deepEqual(mirror, execution.snapshot(id));
  assert.ok(events.some((event) => event.type === 'run' && event.run.state === 'completed'));
  assert.deepEqual(
    events.slice(1).map(({ sequence }) => sequence),
    events.slice(1).map((_, index) => first.sequence + index + 1),
  );
  const refreshes = new Map<string, SessionEvent[]>();
  for (const other of others) {
    const snapshot = execution.snapshot(other.id);
    const observed: SessionEvent[] = [];
    refreshes.set(other.id, observed);
    t.after(execution.watch(other.id, snapshot.sequence, snapshot.epoch, (event) => observed.push(event)));
  }
  const snapshots = events.filter(({ type }) => type === 'snapshot').length;
  assert.equal((await editConfiguration(request, 'sending-mode', { messageMode: 'queue' })).status, 200);
  assert.equal(events.filter(({ type }) => type === 'snapshot').length, snapshots + 1);
  for (const observed of refreshes.values())
    assert.equal(observed.filter(({ type }) => type === 'snapshot').length, 1);
  assert.equal(execution.snapshot(id).epoch, first.epoch);
  assert.deepEqual(mirror, execution.snapshot(id));
  stop();
  assert.notEqual(execution.snapshot(id).epoch, first.epoch);
  for (const [cursor, epoch] of [
    [0, 'previous-process'],
    [Number.MAX_SAFE_INTEGER, first.epoch],
  ] as const) {
    const replay: SessionEvent[] = [];
    execution.watch(id, cursor, epoch, (event) => replay.push(event))();
    assert.equal(replay.length, 1);
    assert.equal(replay[0]?.type, 'snapshot');
  }
  assert.throws(() => execution.watch(id, Number.NaN, first.epoch, () => {}), /Invalid event cursor/);
});

test('append, torn write and fsync failures evict the writer without acknowledging a queued run', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const app = await createMiniHarnessServer(paths);
  t.after(async () => {
    await app.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + (await app.listen(0));
  const headers = { Authorization: 'Bearer ' + app.token };
  const rejected = await app.runtime.ctx.harnessSessions.create();
  for (const invalid of [
    null,
    { message: 'Bad model', model: { provider: 42, id: 'invalid' }, target: { leafId: null } },
    { message: 'Bad thinking', thinkingLevel: 'invalid', target: { leafId: null } },
    { message: 'Bad file', attachments: [{}], target: { leafId: null } },
  ]) {
    const response = await fetch(base + '/api/sessions/' + rejected.id + '/runs', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(invalid),
    });
    assert.equal(response.status, 400);
  }
  assert.equal(app.runtime.ctx.harnessConversation.info(rejected.id), undefined);
  const healthy = await app.runtime.ctx.harnessSessions.create();
  for (const fault of ['append', 'torn', 'sync']) {
    const session = await app.runtime.ctx.harnessSessions.create();
    const readSummary = async () => {
      const response = await fetch(base + '/api/session-summaries?id=' + session.id, { headers });
      const [summary] = await response.json();
      return summary;
    };
    const log = app.runtime.ctx.harnessSessions.log(session.id);
    const file = sessionLogFile(paths.home, session.id);
    const original = readFileSync(file);
    const write = fs.writeSync;
    let shortened = false;
    const mocked =
      fault === 'sync'
        ? t.mock.method(fs, 'fsyncSync', () => {
            throw new Error('Injected sync failure');
          })
        : t.mock.method(fs, 'writeSync', ((
            fd: number,
            bytes: Uint8Array,
            offset: number,
            length: number,
            position: number,
          ) => {
            if (fault === 'torn' && !shortened) {
              shortened = true;
              return write(fd, bytes, offset, Math.floor(length / 2), position);
            }
            throw new Error('Injected append failure');
          }) as typeof fs.writeSync);
    syncBuiltinESMExports();
    try {
      assert.throws(
        () =>
          app.runtime.ctx.harnessConversation.send(session.id, {
            message: 'Unacknowledged',
            origin: { source: 'user' },
          }),
        /Could not write/,
      );
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
    assert.throws(() => log.append({ type: 'plugin-record', namespace: 'fixture', data: null }), /closed/);
    assert.equal(Boolean(app.runtime.ctx.harnessConversation.currentRun(session.id)), false);
    const damaged = readFileSync(file);
    if (fault === 'append') assert.deepEqual(damaged, original);
    if (fault === 'torn') {
      assert.ok(damaged.length > original.length);
      assert.notEqual(damaged.at(-1), 10);
    }
    if (fault === 'sync') assert.equal(damaged.at(-1), 10);
    const details = await fetch(base + '/api/sessions/' + session.id + '/history', { headers });
    assert.equal(details.status, 503);
    assert.equal((await details.json()).code, 'unavailable');
    const execution = app.runtime.ctx.harnessConversation;
    assert.throws(
      () => execution.hasEvent(session.id, { namespace: 'test', key: 'unavailable' }),
      /session diagnostics/,
    );
    const status = await (await fetch(base + '/api/status', { headers })).json();
    assert.match((await readSummary()).logError, /Injected/);
    assert.ok(status.sessionDiagnostics.some(({ id }: { id: string }) => id === session.id));
    assert.deepEqual(readFileSync(file), damaged, 'GET must leave even a torn tail intact');
    assert.equal(await sendRun(app.runtime.ctx, healthy.id, 'Healthy session'), 'Mock response');
    const reopened = app.runtime.ctx.harnessSessions.log(session.id);
    assert.notStrictEqual(reopened, log);
    assert.equal(app.runtime.ctx.harnessConversation.info(session.id), undefined);
    for (const item of app.runtime.ctx.harnessConversation.snapshot(session.id).inputs)
      await app.runtime.ctx.harnessConversation.cancelQueue(session.id, item.id);
    if (fault === 'torn') assert.deepEqual(readFileSync(file), original);
    assert.equal(await sendRun(app.runtime.ctx, session.id, 'Accepted retry'), 'Mock response');
    assert.deepEqual(
      conversationHistory(app.runtime.ctx, session.id)
        .timeline.filter(isViewMessage)
        .filter((message) => message.role === 'user')
        .map(({ text }) => text),
      ['Accepted retry'],
    );
    assert.equal((await readSummary()).logError, undefined);
  }
});

test('Stop targets only the current Run and preserves a paused Inbox across restart', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app, request } = await fixture(t, async ({ messages }) => {
    if (messages.at(-1)?.content.endsWith('Replacement')) {
      entered.release();
      await held.promise;
    }
    return 'Done';
  });
  const ctx = app.runtime.ctx;
  const { id } = await ctx.harnessSessions.create();
  const execution = ctx.harnessConversation;
  execution.send(id, { message: 'First' });
  const first = expectPresent(execution.currentRun(id), 'first run');
  await first.result;
  const pluginEntered = gate();
  const pluginRelease = gate();
  t.after(pluginRelease.release);
  const plugin = execution.runTask(id, async (_, { signal }) => {
    pluginEntered.release();
    await pluginRelease.promise;
    signal.throwIfAborted();
    return 'Plugin task finished';
  });
  await pluginEntered.promise;
  const stop = (taskId: string) => request('/sessions/' + id + '/tasks/' + taskId + '/cancel', 'POST');
  assert.deepEqual((await stop(first.id)).body, { cancelled: false });
  pluginRelease.release();
  assert.equal(await plugin.result, 'Plugin task finished');
  execution.send(id, { message: 'Replacement' });
  const replacement = expectPresent(execution.currentRun(id), 'replacement run');
  await entered.promise;
  assert.deepEqual((await stop(plugin.id)).body, { cancelled: false });
  assert.equal(replacement.signal.aborted, false);
  execution.send(id, { message: 'Queued behind replacement' });
  held.release();
  await replacement.result;
  const queued = expectPresent(execution.currentRun(id), 'Inbox delivery after stale Stop');
  const cancelled = assert.rejects(queued.result, /Stopped by the user/);
  assert.deepEqual((await stop(queued.id)).body, { cancelled: true });
  await cancelled;
  assert.equal(execution.result(id, queued.id)?.run.cancellationReason, 'stop');
  const message = {
    message: 'Background work is complete',
    origin: { source: 'task', taskId: 'task-123' } as const,
    messageId: 'task-123:settled',
    mode: 'queue' as const,
  };
  execution.cancelQueue(id);
  execution.send(id, message);
  await app.runtime.stop();
  await app.runtime.start();
  const restored = app.runtime.ctx.harnessConversation;
  assert.equal(restored.currentRun(id), undefined);
  const receipt = restored.send(id, message);
  assert.equal(receipt, message.messageId);
  assert.deepEqual(
    restored.snapshot(id).inputs.map(({ id }) => id),
    [receipt],
  );
  await sendRun(app.runtime.ctx, id, 'Resume', undefined, { mode: 'queue' });
  await restored.currentRun(id)?.result;
  assert.deepEqual(restored.send(id, message), receipt);
  assert.deepEqual(restored.snapshot(id).inputs, []);
  assert.deepEqual(
    conversationHistory(app.runtime.ctx, id)
      .timeline.filter(isViewMessage)
      .flatMap((entry) => (entry.role === 'user' && entry.origin?.taskId ? [entry.origin.taskId] : [])),
    ['task-123'],
  );
});

test('uncertain session deletion rejects new input and lets an existing run stop', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app, request, paths } = await fixture(t, async () => {
    entered.release();
    await held.promise;
    return 'Answer';
  });
  const {
    harnessSessions: sessions,
    harnessSessionPersistence: storage,
    harnessConversation: execution,
  } = app.runtime.ctx;
  const deleted = await sessions.create();
  const log = sessions.log(deleted.id);
  log.append({ type: 'plugin-record', namespace: 'fixture', data: null });
  const file = sessionLogFile(paths.home, deleted.id);
  const survivor = await sessions.create();
  execution.send(survivor.id, { message: 'Already running' });
  const run = expectPresent(execution.currentRun(survivor.id), 'existing run');
  await entered.promise;

  const remove = storage.remove.bind(storage);
  t.mock.method(
    storage,
    'remove',
    (targets: Parameters<typeof remove>[0]) =>
      remove(targets, async () => {
        throw new SessionCommitError('Lost deletion acknowledgement');
      }),
    { times: 1 },
  );
  assert.equal((await request('/sessions/delete', 'POST', { ids: [deleted.id] })).status, 503);
  assert.equal(storage.stat(deleted.id), undefined);
  const send = (id: string) =>
    request('/sessions/' + id + '/runs', 'POST', { message: 'New input', target: { leafId: null } });
  assert.equal((await send(deleted.id)).status, 503);
  assert.equal((await send(survivor.id)).status, 503);
  assert.equal(
    (await request('/sessions/' + survivor.id + '/context', 'PUT', { settings: null })).status,
    503,
  );
  assert.throws(() => sessions.log(deleted.id), /Restart the Profile/);
  assert.throws(() => log.append({ type: 'plugin-record', namespace: 'fixture', data: null }), /closed/);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);

  const cancelled = assert.rejects(run.result, /Stopped by the user/);
  const stop = await request('/sessions/' + survivor.id + '/tasks/' + run.id + '/cancel', 'POST');
  assert.deepEqual(stop.body, { cancelled: true });
  await cancelled;
  held.release();

  await app.runtime.stop();
  await app.runtime.start();
  const restored = app.runtime.ctx;
  assert.deepEqual(
    restored.harnessSessions.list().map(({ id }) => id),
    [survivor.id],
  );
  assert.equal(restored.harnessConversation.info(survivor.id)?.state, 'cancelled');
  assert.equal(fs.existsSync(file), false);
});

test('a settlement write failure reports a Session Log diagnostic on the live Session', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app, base, headers, request } = await fixture(t, async () => {
    entered.release();
    await held.promise;
    return 'Answer';
  });
  const ctx = app.runtime.ctx;
  const { id } = await ctx.harnessSessions.create();
  const execution = ctx.harnessConversation;
  execution.send(id, { message: 'Finish' });
  const run = expectPresent(execution.currentRun(id), 'active run');
  const failed = assert.rejects(run.result, /Run settlement could not be saved/);
  await entered.promise;
  const stream = await fetch(base + '/api/sessions/' + id + '/events', { headers });
  const write = fs.writeSync;
  const fault = t.mock.method(fs, 'writeSync', ((...args: Parameters<typeof write>) => {
    const line = String(args[1]);
    if (
      line.includes('"namespace":"runs/history"') &&
      line.includes('"key":"' + run.id + '"') &&
      line.includes('"state":"completed"')
    )
      throw new Error('Injected settlement failure');
    return Reflect.apply(write, fs, args);
  }) as typeof write);
  syncBuiltinESMExports();
  try {
    held.release();
    await failed;
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  const events = await readEventsUntil(
    stream,
    (event) => event.type === 'run' && event.run.state === 'completed',
  );
  const terminal = events.at(-1);
  assert.ok(terminal?.type === 'run');
  assert.equal(terminal.run.state, 'completed');
  assert.equal(execution.currentRun(id), undefined);
  const {
    body: [summary],
  } = await request('/session-summaries?id=' + id);
  assert.equal(summary.run, undefined);
  assert.match(summary.logError, /Injected settlement failure/);
});

test('a terminal observer can start the next Run without losing its live owner', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app } = await fixture(t, async ({ messages }) => {
    if (messages.at(-1)?.content === 'Second input') {
      entered.release();
      await held.promise;
      return 'Second answer';
    }
    return 'First answer';
  });
  const { harnessSessions: sessions, harnessConversation: execution } = app.runtime.ctx;
  const { id } = await sessions.create();
  execution.send(id, { message: 'First input', origin: { source: 'user' } });
  const first = expectPresent(execution.currentRun(id), 'first Run');
  const snapshot = execution.snapshot(id);
  let next: typeof first | undefined;
  t.after(
    execution.watch(id, snapshot.sequence, snapshot.epoch, (event) => {
      if (event.type !== 'run' || event.run.id !== first.id || event.run.state !== 'completed') return;
      execution.send(id, { message: 'Second input', origin: { source: 'user' } });
      next = execution.currentRun(id);
    }),
  );
  await first.result;
  const second = expectPresent(next, 'Run started by the terminal observer');
  assert.equal(execution.currentRun(id)?.id, second.id);
  await entered.promise;
  held.release();
  await second.result;
  assert.equal(execution.result(id, second.id)?.answer, 'Second answer');
  assert.deepEqual(execution.snapshot(id).inputs, []);
});

test('an Interrupt Message ID cannot alias the event Entry ID that started a Run', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app } = await fixture(t, async ({ messages }) => {
    if (messages.at(-1)?.content === 'Event input') {
      entered.release();
      await held.promise;
      return 'Event answer';
    }
    return 'Interrupt answer';
  });
  const { harnessSessions: sessions, harnessConversation: execution } = app.runtime.ctx;
  const { id } = await sessions.create();
  execution.postEvent(id, { namespace: 'fixture', key: 'start', title: 'Start', text: 'Event input' });
  const first = expectPresent(execution.currentRun(id), 'event Run');
  await entered.promise;
  const event = expectPresent(
    sessions
      .log(id)
      .branch()
      .find((entry) => sessionEvent(entry)?.key === 'start'),
    'event entry',
  );
  const messageId = execution.send(id, {
    message: 'Interrupt input',
    messageId: event.id,
    mode: 'interrupt',
    origin: { source: 'user' },
  });
  assert.equal(messageId, event.id);
  assert.equal(first.signal.aborted, true);
  await assert.rejects(first.result);
  const second = expectPresent(execution.currentRun(id), 'interrupt Run');
  await second.result;
  assert.equal(execution.result(id, second.id)?.answer, 'Interrupt answer');
  assert.deepEqual(execution.snapshot(id).inputs, []);
});

test('Stop cancels its Task even when durable Inbox updates fail', async (t) => {
  for (const failure of ['acquire', 'pause', 'cancel'] as const) {
    await t.test(failure, async (t) => {
      const entered = gate();
      const held = gate();
      t.after(held.release);
      const { app } = await fixture(t, async () => {
        entered.release();
        await held.promise;
        return 'Answer';
      });
      const { harnessSessions: sessions, harnessConversation: execution } = app.runtime.ctx;
      const { id } = await sessions.create();
      execution.send(id, { message: 'Keep working' });
      const run = expectPresent(execution.currentRun(id), 'active Run');
      await entered.promise;
      execution.send(id, { message: 'Pending steering', mode: 'steer' });
      const log = sessions.log(id);
      const write = fs.writeSync;
      const fault = t.mock.method(fs, 'writeSync', ((...args: Parameters<typeof write>) => {
        const line = String(args[1]);
        if (
          (failure === 'acquire' && line.includes('"namespace":"fixture/stop-failure"')) ||
          (line.includes('"namespace":"runs/inbox"') && line.includes('"type":"' + failure + '"'))
        )
          throw new Error('Injected Stop persistence failure');
        return Reflect.apply(write, fs, args);
      }) as typeof write);
      syncBuiltinESMExports();
      try {
        if (failure === 'acquire')
          assert.throws(
            () => log.append({ type: 'plugin-record', namespace: 'fixture/stop-failure', data: null }),
            /Could not write conversation log/,
          );
        assert.throws(
          () => execution.stop(id, run.id),
          /Could not write conversation log|before reopening its log/,
        );
        assert.equal(run.signal.aborted, true);
      } finally {
        fault.mock.restore();
        syncBuiltinESMExports();
      }
      await assert.rejects(run.result);
    });
  }
});

test('retry continues an accepted failure without duplicating its user input', async (t) => {
  const mock = await createMockProvider(({ messages }) => {
    if (messages.at(-1)?.content.includes('fail this')) throw new Error('Provider rejected this request');
    return 'Earlier response';
  });
  const { root, paths } = createFixturePaths(mock.url);
  const app = await createMiniHarnessServer(paths);
  t.after(async () => {
    await app.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const { harnessSessions: registry, harnessConversation: execution } = app.runtime.ctx;
  const session = await registry.create();
  await sendRun(app.runtime.ctx, session.id, 'Earlier user message');
  const log = registry.log(session.id);
  const beforeFailure = log.leafId;
  seedInbox(log, { id: 'pending', mode: 'queue', text: 'pending' });
  assert.throws(
    () => execution.selectBranch(session.id, { leafId: null, expectedLeafId: beforeFailure }),
    /pending input/,
  );
  assert.deepEqual(
    execution.snapshot(session.id).inputs.map(({ id }) => id),
    ['pending'],
  );
  execution.cancelQueue(session.id, 'pending');
  seedInbox(log, { id: 'recover-this', mode: 'queue', text: 'fail this queued input' });
  const failed = execution.send(session.id, { message: 'Manual input waiting for delivery', mode: 'queue' });
  execution.cancelQueue(session.id, failed);
  const failedTask = expectPresent(execution.currentRun(session.id), 'active run');
  const failedId = failedTask.id;
  await assert.rejects(failedTask.result);
  assert.equal(execution.info(session.id)?.state, 'failed');
  assert.ok(execution.info(session.id)?.inputEntryId);
  const delivered = execution
    .history(session.id)!
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user')
    .find(({ id }) => id === execution.info(session.id)?.inputEntryId);
  assert.equal(delivered?.messageId, 'recover-this');
  const failedLeaf = log.leafId;
  assert.throws(
    () => execution.selectBranch(session.id, { leafId: beforeFailure, expectedLeafId: null }),
    /Conversation changed/,
  );
  execution.selectBranch(session.id, { leafId: beforeFailure, expectedLeafId: failedLeaf });
  assert.equal(execution.info(session.id)?.state, 'completed');
  assert.equal(
    execution.history(session.id).timeline.some(({ type }) => type === 'termination'),
    false,
  );
  assert.throws(
    () =>
      execution.retry(session.id, failedId, log.leafId, { message: 'Continue.', origin: { source: 'user' } }),
    /no longer the failed/,
  );
  execution.selectBranch(session.id, { leafId: failedLeaf, expectedLeafId: beforeFailure });
  assert.equal(execution.info(session.id)?.id, failedId);
  const attachment = {
    name: 'fixture.txt',
    mimeType: 'text/plain',
    bytes: Buffer.from('private text'),
  };
  const part = await savedInput(app.runtime.ctx, [attachment]);
  const accepted = execution.send(session.id, {
    message: 'fail this user input',
    compose: () => [part],
    origin: { source: 'user' },
  });
  const nextTask = expectPresent(execution.currentRun(session.id), 'active run');
  const acceptedId = nextTask.id;
  await assert.rejects(nextTask.result);
  assert.equal(
    execution
      .history(session.id)!
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user')
      .find(({ id }) => id === execution.info(session.id)?.inputEntryId)?.messageId,
    accepted,
  );
  assert.throws(
    () =>
      execution.retry(session.id, failedId, log.leafId, { message: 'Continue.', origin: { source: 'user' } }),
    /no longer the failed conversation run/,
  );
  const beforeRetry = execution
    .history(session.id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
  execution.retry(session.id, acceptedId, log.leafId, {
    message: 'Continue.',
    origin: { source: 'user' },
    thinkingLevel: 'off',
  });
  await expectPresent(execution.currentRun(session.id), 'continuation run').result;
  assert.deepEqual(
    execution
      .history(session.id)
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user'),
    beforeRetry,
  );
  assert.equal(execution.info(session.id)?.state, 'completed');
  assert.equal(execution.history(session.id).selection?.thinkingLevel, 'off');
  assert.deepEqual(
    modelMessages(log)
      .filter((message) => message.role === 'user')
      .at(-1)?.content,
    [{ type: 'text', text: 'Continue.' }],
  );
});

test('delivery failures retain their Message IDs across retry, discard and restart', async (t) => {
  const { app, mock } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: conversation } = ctx;
  const { id } = await sessions.create();
  let blocked = true;
  t.after(
    ctx.on('runs/prepare-input', (content, target) => {
      if (target.sessionId === id && blocked) throw new Error('Delivery blocked');
      return content;
    }),
  );
  const messageId = conversation.send(id, {
    message: 'Retry the same input',
    mode: 'steer',
    messageId: 'retry-identity',
    model: { provider: 'unavailable-model', id: 'missing' },
  });
  const failed = expectPresent(conversation.currentRun(id), 'failed delivery');
  await assert.rejects(failed.result, /Unknown model/);
  assert.ok(
    conversation.snapshot(id).inputs.some((entry) => entry.id === messageId && entry.state === 'failed'),
  );
  blocked = false;
  conversation.retry(id, failed.id, sessions.log(id).leafId, {
    message: 'Continue.',
    origin: { source: 'user' },
    model: { provider: 'local-mock', id: 'mock-model' },
  });
  await expectPresent(conversation.currentRun(id), 'retried delivery').result;
  assert.equal(
    conversation
      .history(id)
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user' && message.messageId === messageId).length,
    1,
  );
  const accepted = sessions
    .log(id)
    .entries()
    .filter(
      (entry) =>
        entry.type === 'plugin-record' &&
        entry.namespace === 'runs/inbox' &&
        (entry.data as { type: string }).type === 'enqueue',
    );
  assert.equal(accepted.length, 1, 'Retry references the original acceptance instead of copying the input');
  blocked = true;
  const discarded = conversation.send(id, { message: 'Discard failed delivery', mode: 'steer' });
  const failure = expectPresent(conversation.currentRun(id), 'delivery to discard');
  await assert.rejects(failure.result, /Delivery blocked/);
  conversation.cancelQueue(id, discarded);
  assert.equal(conversation.snapshot(id).inputs.length > 0, false);
  assert.equal(conversation.info(id)?.retryable, undefined);
  assert.throws(
    () =>
      conversation.retry(id, failure.id, sessions.log(id).leafId, {
        message: 'Continue.',
        origin: { source: 'user' },
      }),
    /No failed delivery/,
  );
  const previous = conversation.settlements(id).map(({ id }) => id);
  const requests = mock.requests.length;
  const model = { provider: 'unavailable-model', id: 'missing' };
  const messages = Array.from({ length: 6 }, (_, index) =>
    conversation.send(id, { message: 'Rejected delivery ' + index, mode: 'steer', model }),
  );
  const batch = expectPresent(conversation.currentRun(id), 'shared failed Run');
  await assert.rejects(batch.result, /Unknown model/);
  await app.runtime.stop();
  await app.runtime.start();
  const restored = app.runtime.ctx.harnessConversation;
  assert.deepEqual(
    restored.settlements(id).map(({ id }) => id),
    [...previous, batch.id],
  );
  assert.equal(restored.currentRun(id), undefined);
  assert.deepEqual(
    restored.snapshot(id).inputs.flatMap((entry) => (entry.state === 'failed' ? [entry.id] : [])),
    messages,
  );
  assert.equal(mock.requests.length, requests);
});

test('atomic creation publishes one first message across concurrent retries and restart', async (t) => {
  const { app } = await fixture(t);
  const command = { message: 'Atomic first input', messageId: 'create-retry' };
  const conversation = app.runtime.ctx.harnessConversation;
  const [first, duplicate] = await Promise.all([conversation.create(command), conversation.create(command)]);
  assert.equal(first.session.id, duplicate.session.id);
  assert.equal(first.messageId, duplicate.messageId);
  await conversation.currentRun(first.session.id)?.result;
  assert.equal(app.runtime.ctx.harnessSessions.list().length, 1);
  await app.runtime.stop();
  await app.runtime.start();
  const restored = app.runtime.ctx.harnessConversation;
  await app.runtime.configuration.update([{ id: 'pi', disabled: true }]);
  const retried = await restored.create({ ...command, message: 'A retry cannot replace accepted content' });
  assert.equal(retried.session.id, first.session.id);
  assert.equal(app.runtime.ctx.harnessSessions.list().length, 1);
  assert.equal(restored.currentRun(first.session.id), undefined);
  await assert.rejects(
    restored.create({ ...command, messageId: 'new-unavailable-input' }),
    /Configure a model/,
  );
  assert.equal(app.runtime.ctx.harnessSessions.list().length, 1);
  assert.deepEqual(
    restored
      .history(first.session.id)
      .timeline.filter(isViewMessage)
      .flatMap((message) => (message.role === 'user' ? [message.text] : [])),
    [command.message],
  );
  assert.equal(
    restored
      .history(first.session.id)
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user' && message.messageId === first.messageId).length,
    1,
  );
});

test(
  'Interrupt accepts multiple inputs, drains the existing tool and then resumes on one lane',
  { timeout: 15000 },
  async (t) => {
    const entered = gate();
    const abort = gate();
    const cleanup = gate();
    let calls = 0;
    const mock = await createMockProvider(({ messages }) =>
      messages.at(-1)?.content === 'Hold tool' ? { tool: 'hold_tool', args: {} } : 'Resumed',
    );
    const { root, paths } = createFixturePaths(mock.url);
    const app = await createMiniHarnessServer(paths);
    const ctx = app.runtime.ctx;
    const { harnessConversation: execution } = ctx;
    const sessions = ctx.harnessSessions;
    const remove = ctx.harnessTools.register({
      name: 'hold_tool',
      access: 'normal',
      description: 'Wait for cleanup',
      parameters: { type: 'object' },
      async execute(_, { signal }) {
        calls++;
        signal.addEventListener('abort', abort.release, { once: true });
        entered.release();
        await cleanup.promise;
        signal.throwIfAborted();
        return { state: 'finished', content: [] };
      },
    });
    t.after(async () => {
      cleanup.release();
      await remove();
      await app.close();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const { id } = await sessions.create();
    const user = { source: 'user' } as const;
    execution.send(id, { message: 'Hold tool', origin: user });
    const first = expectPresent(execution.currentRun(id), 'original run');
    const finished = assert.rejects(first.result, /Interrupted by a new message/);
    await entered.promise;
    assert.deepEqual(
      ctx.harnessTasks.list().map(({ id }) => id),
      [first.id],
    );
    execution.send(id, { message: 'Interrupt one', origin: user });
    await abort.promise;
    execution.send(id, { message: 'Interrupt two', origin: user });
    assert.equal(execution.currentRun(id)?.id, first.id);
    assert.equal(mock.requests.length, 1);
    cleanup.release();
    await finished;
    const replacement = expectPresent(execution.currentRun(id), 'replacement run');
    assert.notEqual(replacement.id, first.id);
    await replacement.result;
    assert.equal(execution.result(id, replacement.id)?.answer, 'Resumed');
    assert.equal(calls, 1);
    assert.equal(mock.requests.length, 2);
    const { timeline } = conversationHistory(app.runtime.ctx, id);
    const interruption = timeline.find((entry) => entry.type === 'termination' && entry.id === first.id);
    assert.ok(interruption?.type === 'termination');
    assert.equal(interruption.state, 'cancelled');
    assert.equal(interruption.cancellationReason, 'interrupt');
    assert.equal(toolRecords(timeline)[0]?.content.state, 'cancelled');
    assert.deepEqual(
      timeline
        .filter(isViewMessage)
        .filter((entry) => entry.role === 'user')
        .map(({ text }) => text),
      ['Hold tool', 'Interrupt one', 'Interrupt two'],
    );
  },
);

test('independent work releases the conversation lane without consuming or interrupting queued input', async (t) => {
  const entered = gate();
  const release = gate();
  const mock = await createMockProvider(() => 'Delivered');
  const { root, paths } = createFixturePaths(mock.url);
  const app = await createMiniHarnessServer(paths);
  t.after(async () => {
    release.release();
    await app.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const ctx = app.runtime.ctx;
  const execution = ctx.harnessConversation;
  const { id } = await ctx.harnessSessions.create();
  const independent = execution.runTask(id, async (_, { signal }) => {
    entered.release();
    await release.promise;
    signal.throwIfAborted();
    throw new Error('Independent task failed');
  });
  const failed = assert.rejects(independent.result, /Independent task failed/);
  await entered.promise;
  assert.equal(execution.currentRun(id), undefined);
  const receipt = execution.send(id, {
    message: 'Wait for the lane',
    mode: 'interrupt',
    messageId: 'queued-input',
  });
  assert.equal(receipt, 'queued-input');
  assert.equal(execution.currentRun(id), undefined);
  assert.equal(independent.signal.aborted, false);
  assert.deepEqual(
    execution.snapshot(id).inputs.map(({ id }) => id),
    [receipt],
  );
  assert.equal(mock.requests.length, 0);
  release.release();
  await failed;
  const next = expectPresent(execution.currentRun(id), 'automatically started conversation run');
  assert.notEqual(next.id, independent.id);
  await next.result;
  assert.equal(execution.result(id, next.id)?.answer, 'Delivered');
  assert.deepEqual(execution.snapshot(id).inputs, []);
  assert.deepEqual(
    execution.settlements(id).map(({ id }) => id),
    [next.id],
  );
});

test('revision cannot take pending input onto a different branch', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const { id } = await sessions.create();
  await sendRun(ctx, id, 'Original input');
  const original = expectPresent(execution.info(id), 'original run');
  const originalLeaf = execution.history(id).leafId;
  const edit = {
    sourceEntryId: original.inputEntryId!,
    expectedLeafId: originalLeaf,
    message: 'Revised input',
  };

  seedInbox(sessions.log(id), { id: 'old-steer', mode: 'steer', text: 'Old branch steering' });
  assert.throws(() => execution.revise(id, edit), /pending input/);
  assert.equal(execution.history(id).leafId, originalLeaf);
  assert.deepEqual(
    execution
      .snapshot(id)
      .inputs.filter(({ mode }) => mode === 'steer')
      .map(({ id }) => id),
    ['old-steer'],
  );
  execution.cancelQueue(id, 'old-steer');

  const entered = gate();
  const release = gate();
  const remove = ctx.on('runs/prepare-input', async (content) => {
    entered.release();
    await release.promise;
    return content;
  });
  let waitingForApproval = false;
  const unblock = ctx.on('conversation/input-restriction', (sessionId) =>
    sessionId === id && waitingForApproval ? 'Waiting for approval' : undefined,
  );
  let queued: string;
  const revision = execution.revise(id, edit);
  const revisionTask = expectPresent(execution.currentRun(id), 'revision run');
  const rejected = assert.rejects(revisionTask.result, /pending input/);
  try {
    await entered.promise;
    const run = expectPresent(execution.currentRun(id), 'revising Run');
    queued = execution.send(id, { message: 'Input received during the edit', mode: 'queue' });
    waitingForApproval = true;
    release.release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(execution.currentRun(id)?.id, run.id);
    assert.equal(execution.history(id).leafId, originalLeaf);
  } finally {
    remove();
    unblock();
    release.release();
    ctx.emit('conversation/input-restriction-changed', id);
  }
  await rejected;
  assert.ok(execution.snapshot(id).inputs.some(({ id, state }) => id === revision && state === 'failed'));
  await waitUntil(
    () => execution.info(id),
    (run) => run?.state === 'completed' && run.id !== original.id,
  );
  const log = sessions.log(id);
  const users = execution
    .history(id)
    .timeline.filter(isViewMessage)
    .filter((message) => message.role === 'user');
  assert.deepEqual(
    users.map(({ id }) => id === original.inputEntryId),
    [true, false],
  );
  assert.equal(users.at(-1)?.messageId, queued);
  assert.ok(log.branch().some(({ id }) => id === originalLeaf));
});

test('a run without delivered input belongs to its settlement point and run lookup does not read stored history', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const { id } = await sessions.create();
  await sendRun(ctx, id, 'Shared history');
  const point = execution.history(id).leafId;
  await sendRun(ctx, id, 'First branch');
  const first = expectPresent(execution.info(id), 'first branch run');
  const firstLeaf = execution.history(id).leafId;
  execution.selectBranch(id, { leafId: point, expectedLeafId: firstLeaf });
  await sendRun(ctx, id, 'Second branch');
  const second = expectPresent(execution.info(id), 'second branch run');
  const secondLeaf = execution.history(id).leafId;
  execution.selectBranch(id, { leafId: point, expectedLeafId: secondLeaf });

  const remove = ctx.on('runs/setup', () => {
    sessions.log(id).append({ type: 'plugin-record', namespace: 'test/preparation', data: 'Preparing' });
    throw new Error('Could not prepare input');
  });
  const pending = execution.send(id, { message: 'Never accepted', mode: 'queue' });
  const failed = expectPresent(execution.currentRun(id), 'attempted run');
  try {
    await assert.rejects(failed.result, /Could not prepare input/);
  } finally {
    remove();
    execution.cancelQueue(id, pending);
  }
  const preparation = execution.history(id).leafId;
  assert.notEqual(preparation, point);
  assert.equal(execution.info(id)?.id, failed.id);
  assert.equal(execution.info(id)?.state, 'failed');
  assert.equal(execution.snapshot(id).run?.retryable, undefined);
  assert.throws(
    () => execution.retry(id, failed.id, preparation, { message: 'Continue.', origin: { source: 'user' } }),
    /No failed delivery/,
  );
  assert.equal(execution.history(id).timeline.at(-1)?.id, failed.id);
  for (const leaf of [point, firstLeaf, secondLeaf])
    assert.equal(
      execution.history(id, leaf).timeline.some(({ id }) => id === failed.id),
      false,
    );
  execution.selectBranch(id, { leafId: firstLeaf, expectedLeafId: preparation });
  assert.equal(execution.info(id)?.id, first.id);
  execution.selectBranch(id, { leafId: secondLeaf, expectedLeafId: firstLeaf });
  assert.equal(execution.info(id)?.id, second.id);

  await app.runtime.stop();
  await app.runtime.start();
  const restored = app.runtime.ctx;
  const storage = restored.harnessSessionPersistence;
  const open = storage.open.bind(storage);
  const probe = t.mock.method(storage, 'open', (snapshot: Parameters<typeof open>[0]) => {
    const reader = open(snapshot);
    reader.read = () => assert.fail('Reading an unchanged Run projection must not replay history');
    reader.entry = () => assert.fail('Reading an unchanged Run projection must not fetch entries');
    return reader;
  });
  const run = () => restored.harnessConversation.info(id);
  assert.equal(run()?.id, second.id);
  assert.equal(run()?.id, second.id);
  probe.mock.restore();
  // Includes plugin-owned waiting-for-user projections, not just the raw Session registry.
  const list = t.mock.method(storage, 'list');
  const stat = t.mock.method(storage, 'stat');
  const opened = t.mock.method(storage, 'open');
  assert.equal(restored.harnessConversation.summaries()[0]?.run?.id, second.id);
  assert.deepEqual([list.mock.callCount(), stat.mock.callCount(), opened.mock.callCount()], [1, 0, 1]);
  const targeted = restored.harnessConversation.summaries([id, id]);
  assert.deepEqual(targeted, [restored.harnessConversation.summary(id)]);
  assert.deepEqual([list.mock.callCount(), stat.mock.callCount(), opened.mock.callCount()], [1, 2, 3]);
  assert.deepEqual(restored.harnessConversation.snapshot(id).summary, targeted[0]);
  assert.equal(opened.mock.callCount(), 4);
});

test('plugin events are visible before delivery and continue the same Run at a turn boundary', async (t) => {
  const entered = gate();
  const held = gate();
  t.after(held.release);
  const { app } = await fixture(t, async ({ messages }) => {
    if (messages.at(-1)?.content === 'Start') {
      entered.release();
      await held.promise;
      return 'First answer';
    }
    return 'Event acknowledged';
  });
  const ctx = app.runtime.ctx;
  const { harnessSessions: sessions, harnessConversation: execution } = ctx;
  const { id } = await sessions.create();
  execution.send(id, { message: 'Start', origin: { source: 'user' } });
  await entered.promise;
  const active = expectPresent(execution.currentRun(id), 'active run');
  const inputEntryId = execution.info(id)?.inputEntryId;
  assert.ok(inputEntryId);
  const event = { namespace: 'fixture', key: 'done', title: 'Fixture completed', text: 'Fixture result' };
  execution.postEvent(id, event);
  execution.postEvent(id, event);
  assert.deepEqual(execution.snapshot(id).inputs, []);
  assert.equal(
    execution.history(id).timeline.filter((entry) => entry.type === 'record' && entry.title === event.title)
      .length,
    1,
  );
  assert.equal(active.signal.aborted, false);
  held.release();
  await active.result;
  assert.equal(execution.info(id)?.id, active.id);
  assert.equal(execution.result(id, active.id)?.answer, 'Event acknowledged');
  assert.equal(execution.info(id)?.inputEntryId, inputEntryId, 'Session events keep the user input identity');
  assert.equal(
    execution.info(id)?.assistantEntryId,
    execution
      .history(id)
      .timeline.filter(isViewMessage)
      .filter((entry) => entry.role === 'assistant')
      .at(-1)?.id,
  );
  assert.deepEqual(
    execution
      .history(id)
      .timeline.filter(isViewMessage)
      .filter((message) => message.role === 'user')
      .map(({ text }) => text),
    ['Start'],
  );
  assert.deepEqual(
    modelMessages(sessions.log(id))
      .filter((message) => message.role === 'user')
      .at(-1)?.content,
    [{ type: 'text', text: 'Fixture result' }],
  );
});
