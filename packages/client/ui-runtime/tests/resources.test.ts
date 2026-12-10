import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'mini-harness/cordis';
import { createResourceProvider } from '../src/browser/resource.ts';
import { createNotifier } from '../src/browser/observable.ts';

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
test('following changes resource identity and rejects late results', async () => {
  const owner = new Context(),
    first = deferred<string>(),
    second = deferred<string>();
  const requests = new Map<string, AbortSignal>();
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load(id, signal) {
        requests.set(id, signal);
        return id === 'first' ? first.promise : second.promise;
      },
    },
    owner.fiber,
  );
  let id: string | undefined = 'first';
  const listeners = new Set<() => void>();
  const followed = provider.follow(
    {
      getSnapshot: () => id,
      subscribe(notify) {
        listeners.add(notify);
        return () => {
          listeners.delete(notify);
        };
      },
    },
    owner.fiber.signal,
  );
  await Promise.resolve();
  id = 'second';
  for (const notify of listeners) notify();
  assert.equal(requests.get('first')?.aborted, true);
  first.resolve('stale');
  await first.promise;
  assert.equal(followed.getSnapshot().data, undefined);
  const reading = followed.read();
  await Promise.resolve();
  second.resolve('current');
  assert.equal(await reading, 'current');
  id = undefined;
  for (const notify of listeners) notify();
  assert.deepEqual(followed.getSnapshot(), { data: undefined, pending: false });
  await owner.fiber.dispose();
  assert.equal(listeners.size, 0);
});
