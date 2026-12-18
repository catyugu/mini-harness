import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@mini-harness/cordis';
import { createResourceProvider } from '../src/browser/resource.ts';
import { createBinding, createNotifier } from '../src/browser/observable.ts';

test('observable callbacks dispose independently, isolate errors and stop with their owner', () => {
  const owner = new AbortController(),
    consumer = new AbortController();
  const errors: unknown[] = [];
  const notifications = createNotifier(owner.signal, (error) => errors.push(error));
  let calls = 0;
  const callback = () => calls++;
  const dispose = notifications.subscribe(callback);
  const failure = new Error('Observer failed');
  notifications.subscribe(() => {
    throw failure;
  });
  notifications.subscribe(callback, consumer.signal);
  notifications.notify();
  assert.equal(calls, 2);
  dispose();
  notifications.notify();
  assert.equal(calls, 3);
  consumer.abort();
  notifications.notify();
  assert.equal(calls, 3);
  assert.deepEqual(errors, [failure, failure, failure]);
  const binding = createBinding<object>(owner.signal);
  const sameProvider = {};
  const first = binding.bind(sameProvider);
  const second = binding.bind(sameProvider);
  first();
  assert.equal(binding.getSnapshot(), sameProvider);
  second();
  assert.equal(binding.getSnapshot(), undefined);
  owner.abort();
  notifications.subscribe(callback);
  notifications.notify();
  assert.equal(calls, 3);
  assert.equal(errors.length, 3);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
test('native Fiber keeps shared work, releases one subscription, and drains on provider unload', async () => {
  const owner = new Context();
  const work = deferred<string>();
  let requests = 0;
  let request!: AbortSignal;
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load(_id, signal) {
        requests++;
        request = signal;
        return work.promise;
      },
    },
    owner.fiber,
  );
  const first = new AbortController(),
    second = new AbortController();
  const a = provider.acquire('attachment', first.signal),
    b = provider.acquire('attachment', second.signal);
  let notifications = 0;
  const notify = () => notifications++;
  a.subscribe(notify);
  b.subscribe(notify);
  const cancelled = assert.rejects(a.read(), { name: 'AbortError' });
  const reading = b.read();
  await Promise.resolve();
  assert.equal(requests, 1);
  first.abort();
  await cancelled;
  assert.equal(request.aborted, false);
  work.resolve('bytes');
  assert.equal(await reading, 'bytes');
  assert.equal(notifications, 1);
  assert.equal(await b.read(), 'bytes');
  assert.equal(requests, 1);
  const other = new Context();
  const independent = createResourceProvider(
    { key: (id: string) => id, load: async () => 'other' },
    other.fiber,
  );
  assert.equal(await independent.acquire('attachment', other.fiber.signal).read(), 'other');
  await other.fiber.dispose();
  assert.equal(await b.read(), 'bytes');
  second.abort();
  assert.equal(request.aborted, true);
  await owner.fiber.dispose();
  const drainingOwner = new Context(),
    cleanup = deferred<string>();
  const draining = createResourceProvider(
    { key: (id: string) => id, load: () => cleanup.promise },
    drainingOwner.fiber,
  );
  draining.acquire('pending', new AbortController().signal);
  await Promise.resolve();
  let finished = false;
  const disposed = drainingOwner.fiber.dispose().then(() => {
    finished = true;
  });
  await Promise.resolve();
  assert.equal(finished, false);
  cleanup.resolve('cancelled');
  await disposed;
  assert.equal(finished, true);
  assert.throws(() => draining.acquire('pending', new AbortController().signal), { name: 'AbortError' });
});
test('passive sources do not retain inactive descriptors and share active resource generations', async () => {
  const owner = new Context();
  const requests: { id: string; signal: AbortSignal; work: ReturnType<typeof deferred<string>> }[] = [];
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load(id, signal) {
        const work = deferred<string>();
        requests.push({ id, signal, work });
        return work.promise;
      },
    },
    owner.fiber,
  );
  const source = provider.source('first');
  const idle = provider.source(undefined);
  assert.equal(provider.source(undefined), idle);
  assert.deepEqual(source.getSnapshot(), { pending: true });
  assert.deepEqual(idle.getSnapshot(), { pending: false });
  const stopIdle = idle.subscribe(() => assert.fail('The absent address does not publish'));
  assert.equal(requests.length, 0);
  stopIdle();
  const invalidated: string[] = [];
  const invalidate = () =>
    provider.invalidate((id) => {
      invalidated.push(id);
      return false;
    });
  for (let i = 0; i < 20; i++) provider.source('abandoned-' + i).getSnapshot();
  await provider.refresh('unheld');
  await invalidate();
  assert.deepEqual(invalidated, []);
  assert.equal(requests.length, 0);

  let notices = 0;
  const stopFirst = source.subscribe(() => notices++);
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(provider.source('first'), source);
  await invalidate();
  assert.deepEqual(invalidated.splice(0), ['first']);
  const stopReplacement = provider.source('first').subscribe(() => notices++);
  stopFirst();
  assert.equal(requests[0]!.signal.aborted, false);
  assert.equal(requests.length, 1);
  stopReplacement();
  assert.equal(requests[0]!.signal.aborted, true);
  assert.deepEqual(source.getSnapshot(), { pending: true });
  await invalidate();
  assert.deepEqual(invalidated, []);

  const stopReopened = source.subscribe(() => notices++);
  const other = provider.source('second');
  const stopOther = other.subscribe(() => notices++);
  await Promise.resolve();
  assert.deepEqual(
    requests.map(({ id }) => id),
    ['first', 'first', 'second'],
  );
  assert.equal(provider.source('first'), source);
  requests[0]!.work.resolve('late');
  await new Promise<void>(setImmediate);
  assert.equal(source.getSnapshot().data, undefined);
  requests[1]!.work.resolve('first value');
  requests[2]!.work.resolve('second value');
  await new Promise<void>(setImmediate);
  assert.equal(source.getSnapshot().data, 'first value');
  assert.equal(other.getSnapshot().data, 'second value');
  assert.equal(notices, 2);
  stopReopened();
  assert.equal(requests[1]!.signal.aborted, true);
  assert.equal(requests[2]!.signal.aborted, false);
  assert.deepEqual(source.getSnapshot(), { pending: true });
  stopOther();
  await invalidate();
  assert.deepEqual(invalidated, []);
  await owner.fiber.dispose();
  assert.throws(() => source.subscribe(() => {}), { name: 'AbortError' });
  assert.equal(requests.length, 3);
});
