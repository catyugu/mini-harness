import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionReplay } from '../src/events.ts';
import {
  applySessionEvent,
  type SessionDelta,
  type SessionSnapshot,
} from '@mini-harness/conversation-stream';

function snapshot(replay: SessionReplay, partial = ''): Extract<SessionDelta, { type: 'snapshot' }> {
  return {
    type: 'snapshot',
    epoch: replay.epoch,
    sequence: replay.sequence,
    leafId: null,
    timeline: [],
    partial,
    records: [],
    inputs: [],
    summary: {
      id: 'session',
      title: 'Session',
      titleSource: 'manual',
      workspaceId: null,
      ownerId: null,
      origin: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      waitingForUser: false,
    },
  };
}

test('watchers preserve reentrant publication order and skip cancelled deliveries', () => {
  const replay = new SessionReplay();
  let partial = '';
  const current = () => snapshot(replay, partial);
  const { type: _type, ...initial } = current();
  const states: Record<'first' | 'second' | 'joining', SessionSnapshot> = {
    first: initial,
    second: initial,
    joining: initial,
  };
  const seen = { first: [] as number[], second: [] as number[], joining: [] as number[] };
  const ended: string[] = [];
  const receive = (name: keyof typeof states, event: SessionDelta) => {
    seen[name].push(event.sequence);
    states[name] = applySessionEvent(states[name], event);
  };
  const publish = (text: string) => {
    partial += text;
    replay.publish({ type: 'delta', text });
  };
  const stopFirst = replay.watch(
    0,
    undefined,
    (event) => {
      assert.equal(replay.watched, true);
      receive('first', event);
      if (event.type === 'snapshot') {
        publish('primed');
        return;
      }
      if (event.sequence === 5) {
        publish(' queued');
        publish(' discarded');
        stopSecond();
      } else if (event.sequence === 6) replay.close();
      if (event.sequence !== 2) return;
      replay.watch(
        0,
        undefined,
        (initial) => {
          receive('joining', initial);
          if (initial.type !== 'snapshot') return;
          publish(' second');
          publish(' third');
        },
        current,
        () => ended.push('joining'),
      );
    },
    current,
    () => ended.push('first'),
  );
  const stopSecond = replay.watch(
    1,
    replay.epoch,
    (event) => receive('second', event),
    current,
    () => ended.push('second'),
  );
  states.second = { ...states.first };
  publish(' first');
  assert.deepEqual(seen, { first: [0, 1, 2, 3, 4], second: [2, 3, 4], joining: [2, 3, 4] });
  for (const state of Object.values(states)) {
    assert.equal(state.sequence, 4);
    assert.equal(state.partial, partial);
  }
  publish(' shutdown');
  assert.deepEqual(seen.first, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(seen.second, [2, 3, 4]);
  assert.deepEqual(ended, ['first', 'joining']);
  assert.equal(replay.watched, false);
  stopFirst();
});

test('initial observer failure stays synchronous and drains accepted publications to other watchers', () => {
  const replay = new SessionReplay();
  const seen: number[] = [];
  const stop = replay.watch(
    0,
    replay.epoch,
    (event) => seen.push(event.sequence),
    () => snapshot(replay),
    () => {},
  );
  const failure = new Error('Initial observer failed');
  let calls = 0;
  assert.throws(
    () =>
      replay.watch(
        0,
        undefined,
        () => {
          calls++;
          replay.publish({ type: 'delta', text: 'accepted' });
          throw failure;
        },
        () => snapshot(replay),
        () => {},
      ),
    (error) => error === failure,
  );
  replay.publish({ type: 'delta', text: 'later' });
  assert.deepEqual(seen, [1, 2]);
  assert.equal(calls, 1);
  stop();
  assert.equal(replay.watched, false);
});

test('oversized events reach live mirrors and require a snapshot on reconnect', () => {
  const replay = new SessionReplay();
  const { type: _type, ...initial } = snapshot(replay);
  let live: SessionSnapshot = initial;
  let restored: SessionSnapshot = initial;
  replay.watch(
    0,
    replay.epoch,
    (event) => (live = applySessionEvent(live, event)),
    () => snapshot(replay),
    () => {},
  );
  const text = 'x'.repeat(1024 * 1024);
  replay.publish({ type: 'delta', text });
  assert.equal(live.partial, text);
  let snapshots = 0;
  replay.watch(
    0,
    replay.epoch,
    (event) => (restored = applySessionEvent(restored, event)),
    () => {
      snapshots++;
      return { ...live, type: 'snapshot' };
    },
    () => {},
  );
  assert.equal(snapshots, 1);
  replay.publish({ type: 'delta', text: ' continued' });
  assert.deepEqual(restored, live);
  assert.equal(live.partial, text + ' continued');
});

test('a delivery commit replaces the pending input and appends history in one event', () => {
  const replay = new SessionReplay();
  const { type: _type, ...initial } = snapshot(replay);
  const state: SessionSnapshot = {
    ...initial,
    inputs: [
      {
        id: 'accepted',
        mode: 'steer',
        origin: { source: 'user' },
        timestamp: 1,
        text: 'Steer',
        parts: {},
        state: 'pending',
      },
    ],
  };
  const next = applySessionEvent(state, {
    type: 'branch',
    epoch: state.epoch,
    sequence: state.sequence + 1,
    summary: state.summary,
    leafId: 'delivered',
    entries: [
      {
        type: 'message',
        role: 'user',
        id: 'delivered',
        runId: 'run',
        parentId: null,
        timestamp: 2,
        messageId: 'accepted',
        origin: { source: 'user' },
        text: 'Steer',
        parts: {},
      },
    ],
    inputs: [],
  });
  assert.equal(next.timeline[0]?.id, 'delivered');
  assert.deepEqual(next.inputs, []);
  assert.equal(next.leafId, 'delivered');
  assert.deepEqual(applySessionEvent(state, { ...next, type: 'snapshot' }), next);
});
