import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionReplay } from '../src/events.ts';
import { applySessionEvent, type SessionEvent, type SessionSnapshot } from '../src/shared/stream.ts';

function snapshot(replay: SessionReplay, partial = ''): Extract<SessionEvent, { type: 'snapshot' }> {
  return {
    type: 'snapshot',
    epoch: replay.epoch,
    sequence: replay.sequence,
    leafId: null,
    timeline: [],
    partial,
    records: [],
    queue: [],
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

test('nested watches preserve publication order for every session mirror', () => {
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
  const receive = (name: keyof typeof states, event: SessionEvent) => {
    seen[name].push(event.sequence);
    states[name] = applySessionEvent(states[name], event);
  };
  const publish = (text: string) => {
    partial += text;
    replay.publish({ type: 'delta', text });
  };
  replay.watch(
    0,
    replay.epoch,
    (event) => {
      receive('first', event);
      if (event.sequence !== 1) return;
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
        () => {},
      );
    },
    current,
    () => {},
  );
  replay.watch(
    0,
    replay.epoch,
    (event) => receive('second', event),
    current,
    () => {},
  );
  publish('first');
  assert.deepEqual(seen, { first: [1, 2, 3], second: [1, 2, 3], joining: [1, 2, 3] });
  for (const state of Object.values(states)) {
    assert.equal(state.sequence, 3);
    assert.equal(state.partial, partial);
  }
});

test('the first watcher is registered while priming and receives reentrant publications', () => {
  const replay = new SessionReplay();
  const seen: number[] = [];
  const stop = replay.watch(
    0,
    undefined,
    (event) => {
      assert.equal(replay.watched, true);
      seen.push(event.sequence);
      if (event.type !== 'snapshot') return;
      replay.publish({ type: 'delta', text: 'first' });
      replay.publish({ type: 'delta', text: 'second' });
    },
    () => snapshot(replay),
    () => {},
  );
  assert.deepEqual(seen, [0, 1, 2]);
  stop();
  assert.equal(replay.watched, false);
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

test('queued publications skip cancelled watchers and stop when the replay closes', () => {
  const replay = new SessionReplay();
  const first: number[] = [];
  const second: number[] = [];
  let ended = 0;
  replay.watch(
    0,
    replay.epoch,
    (event) => {
      first.push(event.sequence);
      if (event.sequence === 1) {
        replay.publish({ type: 'delta', text: 'queued' });
        replay.publish({ type: 'delta', text: 'discarded' });
        stop();
      } else replay.close();
    },
    () => snapshot(replay),
    () => ended++,
  );
  const stop = replay.watch(
    0,
    replay.epoch,
    (event) => second.push(event.sequence),
    () => snapshot(replay),
    () => ended++,
  );
  replay.publish({ type: 'delta', text: 'first' });
  assert.deepEqual(first, [1, 2]);
  assert.deepEqual(second, []);
  assert.equal(ended, 1);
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
