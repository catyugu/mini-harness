import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionSnapshot, InputMessage } from '@mini-harness/conversation/stream';
import type { ViewMessage } from '@mini-harness/conversation/message';
import { createTimeline } from '../src/browser/conversation/timeline.ts';
import type { SessionState } from '../src/browser/session-data/api.ts';
import type { RecordViewMetadata } from '../src/browser/history-api.tsx';

function observable<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next: T) {
      value = next;
      for (const listener of listeners) listener();
    },
    listeners,
  };
}
const user = (id: string): ViewMessage => ({
  type: 'message',
  role: 'user',
  id,
  parentId: null,
  timestamp: 1,
  text: id,
  attachments: [],
  origin: { source: 'user' },
});
const snapshot = (timeline: SessionSnapshot['timeline']): SessionSnapshot => ({
  epoch: 'one',
  sequence: 1,
  leafId: timeline.at(-1)?.id ?? null,
  timeline,
  records: [],
  partial: '',
  queue: [],
  summary: {
    id: 'session',
    workspaceId: null,
    ownerId: null,
    origin: null,
    title: '',
    titleSource: 'auto',
    createdAt: '',
    updatedAt: '',
    waitingForUser: false,
  },
  run: { id: 'active', sessionId: 'session', state: 'running', inputEntryId: null, createdAt: '' },
});
const state = (data: SessionSnapshot): SessionState => ({
  data,
  partialId: Symbol(),
  operation: undefined,
  error: undefined,
  connection: 'connected',
});

test('streaming updates keep completed groups and do not reread committed message content', () => {
  let reads = 0;
  const entries = Array.from({ length: 100 }, (_, index): ViewMessage[] => [
    user('user-' + index),
    {
      type: 'message',
      role: 'assistant',
      id: 'answer-' + index,
      parentId: 'user-' + index,
      timestamp: 1,
      runId: 'run-' + index,
      get content() {
        reads++;
        return [{ type: 'text' as const, text: 'Answer ' + index }];
      },
    },
  ]).flat();
  const source = observable<Readonly<SessionState> | undefined>(state(snapshot(entries)));
  const renderers = observable<readonly { key: string; metadata?: RecordViewMetadata }[]>([]);
  const owner = new AbortController();
  const timeline = createTimeline(source, renderers, owner.signal);
  const first = timeline.getSnapshot()[1];
  const baseline = reads;
  let current = snapshot(entries);
  for (let index = 0; index < 50; index++) {
    current = {
      ...current,
      partial: 'stream ' + index,
      records: [
        {
          type: 'record',
          id: 'tool',
          plugin: 'example',
          instanceId: 'example',
          kind: 'progress',
          title: 'Output ' + index,
        },
      ],
    };
    source.set(state(current));
    assert.equal(timeline.getSnapshot()[1], first);
  }
  assert.equal(reads, baseline, 'only the active tail is recomputed');
  const published = timeline.getSnapshot();
  source.set(state({ ...current, partial: current.partial + 'next token' }));
  assert.equal(timeline.getSnapshot(), published, 'text appends do not regroup even the active tail');
  source.set(state(snapshot([user('branch')])));
  assert.equal(timeline.getSnapshot().length, 1);
  assert.equal(timeline.getSnapshot()[0]?.id, 'branch');
  owner.abort();
  assert.equal(source.listeners.size, 0);
  assert.equal(renderers.listeners.size, 0);
});

test('record producers choose standalone placement and accepted input stays a first-class timeline node', () => {
  const record = {
    type: 'record' as const,
    id: 'checkpoint',
    plugin: 'example',
    instanceId: 'example',
    kind: 'checkpoint',
    title: 'Summary',
    runId: 'active',
  };
  const input: InputMessage = {
    type: 'input',
    id: 'accepted',
    timestamp: 2,
    text: 'Steer',
    attachments: [],
    origin: { source: 'user' },
    state: 'failed',
    reason: 'Delivery failed',
  };
  const source = observable<Readonly<SessionState> | undefined>(
    state({ ...snapshot([user('first'), record, input]), partial: 'Working' }),
  );
  const renderers = observable<readonly { key: string; metadata?: RecordViewMetadata }[]>([
    { key: 'example:checkpoint', metadata: { placement: 'standalone' } },
  ]);
  const owner = new AbortController();
  const timeline = createTimeline(source, renderers, owner.signal);
  assert.deepEqual(
    timeline.getSnapshot().map(({ type }) => type),
    ['message', 'record', 'turn', 'input'],
  );
  assert.equal(timeline.getSnapshot().at(-1), input);
  renderers.set([]);
  assert.deepEqual(
    timeline.getSnapshot().map(({ type }) => type),
    ['message', 'turn', 'input'],
  );
  owner.abort();
});

test('run settlement closes text and record-only turns and command facts fold at their original position', () => {
  const assistant: ViewMessage = {
    type: 'message',
    role: 'assistant',
    id: 'answer',
    parentId: 'question',
    timestamp: 2,
    runId: 'active',
    content: [{ type: 'text', text: 'Intermediate' }],
  };
  let data = snapshot([user('question'), assistant]);
  const source = observable<Readonly<SessionState> | undefined>(state(data));
  const renderers = observable<readonly { key: string; metadata: RecordViewMetadata }[]>([]);
  const lifetime = new AbortController();
  const timeline = createTimeline(source, renderers, lifetime.signal);
  const current = timeline.getSnapshot().at(-1);
  assert.ok(current?.type === 'turn');
  assert.equal(current.completed, false);
  data = { ...data, run: { ...data.run!, state: 'completed' } };
  source.set(state(data));
  const completed = timeline.getSnapshot().at(-1);
  assert.ok(completed?.type === 'turn');
  assert.equal(completed.id, current.id);
  assert.equal(completed.completed, true, 'run state alone admits the completed turn');
  const record = {
    type: 'record' as const,
    id: 'result',
    plugin: 'fixture',
    instanceId: 'fixture',
    kind: 'result',
    title: 'Result',
    runId: 'active',
  };
  source.set(state({ ...data, timeline: [record] }));
  const only = timeline.getSnapshot()[0];
  assert.ok(only?.type === 'turn');
  assert.equal(only.completed, true);
  assert.equal(only.messages, undefined);
  const command = { ...record, id: 'command', kind: 'command', content: 'running' };
  renderers.set([
    {
      key: 'fixture:command',
      metadata: {
        placement: 'standalone',
        command(record) {
          const identity = { id: record.id, name: 'compact' };
          return record.content === 'running'
            ? { ...identity, phase: 'running' }
            : { ...identity, phase: 'done', outcome: 'completed' };
        },
      },
    },
  ]);
  source.set(state({ ...data, timeline: [command, user('after'), { ...command, content: 'done' }] }));
  assert.deepEqual(
    timeline.getSnapshot().map(({ id }) => id),
    ['command', 'after'],
  );
  const folded = timeline.getSnapshot()[0];
  assert.ok(folded?.type === 'record');
  assert.equal(folded.content, 'done');
  lifetime.abort();
});
