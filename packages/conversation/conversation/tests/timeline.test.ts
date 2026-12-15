import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionSnapshot, InboxEntry } from '../src/shared/stream.ts';
import type { ViewMessage } from '../src/shared/message.ts';
import { createTimeline } from '../src/browser/conversation/timeline.ts';
import type { SessionState } from '../src/browser/client.ts';
import type { RecordPlacement } from '../src/browser/client.ts';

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
  runId: id.startsWith('user-') ? id.replace('user-', 'run-') : 'active',
  id,
  parentId: null,
  timestamp: 1,
  text: id,
  attachments: [],
  origin: { source: 'user' },
});
const snapshot = (timeline: SessionSnapshot['timeline'], inputs: InboxEntry[] = []): SessionSnapshot => ({
  epoch: 'one',
  sequence: 1,
  leafId: timeline.at(-1)?.id ?? null,
  timeline,
  records: [],
  partial: '',
  inputs,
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

test('timeline streaming, placement and branch updates retain committed group identity', () => {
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
  const renderers = observable<readonly { key: string; metadata?: RecordPlacement }[]>([]);
  const owner = new AbortController();
  const timeline = createTimeline(source, renderers, owner.signal);
  const first = timeline.getSnapshot()[1];
  assert.equal(source.listeners.size, 0, 'snapshot reads do not acquire upstream sources');
  assert.equal(renderers.listeners.size, 0);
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
  const record = {
    type: 'record' as const,
    id: 'checkpoint',
    plugin: 'example',
    instanceId: 'example',
    kind: 'checkpoint',
    title: 'Summary',
    runId: 'active',
  };
  const input: InboxEntry = {
    mode: 'steer',
    id: 'accepted',
    timestamp: 2,
    text: 'Steer',
    attachments: [],
    origin: { source: 'user' },
    state: 'failed',
    reason: 'Delivery failed',
  };
  source.set(state({ ...snapshot([user('first'), record], [input]), partial: 'Working' }));
  renderers.set([{ key: 'example:checkpoint', metadata: { placement: 'standalone' } }]);
  assert.deepEqual(
    timeline.getSnapshot().map(({ type }) => type),
    ['message', 'record', 'turn', 'input'],
  );
  assert.deepEqual(timeline.getSnapshot().at(-1), { ...input, type: 'input' });
  renderers.set([]);
  assert.deepEqual(
    timeline.getSnapshot().map(({ type }) => type),
    ['message', 'turn', 'input'],
  );

  const assistant = (
    id: string,
    content: Extract<ViewMessage, { role: 'assistant' }>['content'],
  ): ViewMessage => ({
    type: 'message',
    role: 'assistant',
    id,
    runId: 'active',
    parentId: null,
    timestamp: 3,
    content,
  });
  const preamble = assistant('preamble', [
    { type: 'text', text: 'Checking files.' },
    { type: 'toolCall', id: 'read-call', name: 'read', arguments: { path: 'note.txt' } },
  ]);
  const final = assistant('delivery', [
    { type: 'text', text: '## Result' },
    { type: 'text', text: '\nFirst paragraph.' },
    { type: 'thinking', thinking: 'Private reasoning' },
    { type: 'text', text: 'Second paragraph.' },
  ]);
  const delivered = [user('first'), preamble, record, final];
  const parts = () => timeline.getSnapshot().flatMap((row) => (row.type === 'turn' ? row.parts : []));
  const groups = () => parts().filter((part) => part.type === 'execution');
  const progress = { ...record, id: 'second-tool', kind: 'progress' };
  const firstMessage = user('first');
  source.set(state({ ...snapshot([firstMessage]), records: [record] }));
  const initialGroup = groups()[0]!;
  assert.equal(initialGroup.active, true);
  source.set(state({ ...snapshot([firstMessage, record]), partial: 'Checking files.' }));
  assert.deepEqual(
    parts().map((part) => part.type),
    ['execution', 'partial'],
  );
  assert.equal(groups()[0]?.id, initialGroup.id);
  assert.equal(groups()[0]?.active, false);
  source.set(state({ ...snapshot([firstMessage, record, preamble]), records: [progress] }));
  const secondGroup = groups()[1]!;
  assert.deepEqual(
    groups().map((group) => group.active),
    [false, true],
  );
  const later = { ...progress, id: 'third-tool' };
  const textless = assistant('tool-step', [
    { type: 'toolCall', id: 'next-call', name: 'read', arguments: {} },
  ]);
  source.set(state({ ...snapshot([firstMessage, record, preamble, later, textless]), records: [progress] }));
  assert.equal(
    groups()[1]?.id,
    secondGroup.id,
    'parallel settlement and textless steps retain group identity',
  );
  assert.deepEqual(
    groups()[1]?.records.map(({ id }) => id),
    ['third-tool', 'second-tool'],
  );
  const fresh = createTimeline(source, renderers, owner.signal);
  assert.deepEqual(
    fresh
      .getSnapshot()
      .flatMap((row) =>
        row.type === 'turn'
          ? row.parts.filter((part) => part.type === 'execution').map((part) => part.active)
          : [],
      ),
    [false, true],
  );
  source.set(state(snapshot([firstMessage, record, preamble, later, textless, progress, final])));
  assert.deepEqual(
    parts().map((part) => part.type),
    ['execution', 'text', 'execution', 'text', 'text'],
  );
  assert.equal(groups()[1]?.id, secondGroup.id);
  assert.deepEqual(
    groups().map((group) => group.active),
    [false, false],
  );
  const previousBranch = groups()[0]?.id;
  source.set(
    state(snapshot([firstMessage, record, assistant('edited', [{ type: 'text', text: 'Edited' }])])),
  );
  assert.notEqual(groups()[0]?.id, previousBranch, 'a branch replacement resets shared ancestor disclosures');

  const footers = () =>
    timeline
      .getSnapshot()
      .flatMap((row) =>
        row.type === 'turn' && row.footer
          ? [{ identity: row.responseId, copy: row.footer.rawText, fork: row.footer.messages.at(-1)?.id }]
          : [],
      );
  source.set(state(snapshot(delivered, [input])));
  assert.deepEqual(footers(), [], 'pending input and display records cannot settle a response');
  const steered = [...delivered, user('steered'), assistant('next', [{ type: 'text', text: 'Progress' }])];
  source.set(state(snapshot(steered)));
  const firstResponse = footers();
  assert.equal(firstResponse.length, 1);
  assert.equal(firstResponse[0]?.copy, '## Result\nFirst paragraph.\n\nSecond paragraph.');
  assert.equal(firstResponse[0]?.fork, 'delivery');
  renderers.set([{ key: 'example:checkpoint', metadata: { placement: 'standalone' } }]);
  assert.deepEqual(footers(), firstResponse);
  renderers.set([]);
  assert.deepEqual(footers(), firstResponse);
  const continuation = { type: 'continuation' as const, id: 'delivery-event', runId: 'active' };
  const interrupted = snapshot([...steered, continuation]);
  interrupted.run = { ...interrupted.run!, state: 'cancelled' };
  source.set(state(interrupted));
  assert.equal(footers().length, 2);
  assert.deepEqual(
    footers().map(({ copy }) => copy),
    ['## Result\nFirst paragraph.\n\nSecond paragraph.', ''],
  );
  const completed = snapshot([...steered, continuation, assistant('last', [{ type: 'text', text: 'Done' }])]);
  completed.run = { ...completed.run!, state: 'completed' };
  source.set(state(completed));
  assert.deepEqual(
    footers().map(({ copy }) => copy),
    ['## Result\nFirst paragraph.\n\nSecond paragraph.', 'Done'],
  );

  const settled = footers();
  const nextRun = snapshot([...completed.timeline, { ...user('successor'), runId: 'successor' }]);
  nextRun.run = { ...nextRun.run!, id: 'successor' };
  nextRun.partial = 'Uncommitted successor text';
  source.set(state(nextRun));
  assert.deepEqual(footers(), settled, 'a later Run does not hide historical response footers');

  for (const stateName of ['cancelled', 'failed'] as const) {
    const withoutAnswer = snapshot([user('first'), preamble, record]);
    withoutAnswer.run = { ...withoutAnswer.run!, state: stateName };
    source.set(state(withoutAnswer));
    assert.deepEqual(
      footers().map(({ copy }) => copy),
      [''],
    );
    const withAnswer = snapshot(delivered);
    withAnswer.run = { ...withAnswer.run!, state: stateName };
    source.set(state(withAnswer));
    assert.deepEqual(
      footers().map(({ copy }) => copy),
      ['## Result\nFirst paragraph.\n\nSecond paragraph.'],
    );
  }

  source.set(state(snapshot([user('branch')])));
  assert.equal(timeline.getSnapshot().length, 1);
  assert.equal(timeline.getSnapshot()[0]?.id, 'branch');
  let notifications = 0;
  const unsubscribe = timeline.subscribe(() => notifications++);
  assert.equal(source.listeners.size, 1);
  assert.equal(renderers.listeners.size, 1);
  const baselineNotifications = notifications;
  source.set(state(snapshot([user('subscribed')])));
  assert.equal(notifications, baselineNotifications + 1);
  assert.equal(timeline.getSnapshot()[0]?.id, 'subscribed');
  unsubscribe();
  assert.equal(source.listeners.size, 0);
  assert.equal(renderers.listeners.size, 0);
  const release = timeline.subscribe(() => {});
  owner.abort();
  release();
  assert.equal(source.listeners.size, 0);
  assert.equal(renderers.listeners.size, 0);
});
