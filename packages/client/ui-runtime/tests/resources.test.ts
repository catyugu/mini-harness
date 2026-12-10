import assert from 'node:assert/strict';
import test from 'node:test';
import { createResourceProvider } from '../src/browser/resource.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

test('resource consumers share reads within a provider and release only their own lease', async () => {
  const owner = new AbortController();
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
    owner.signal,
  );
  const first = new AbortController();
  const second = new AbortController();
  const a = provider.acquire('attachment', first.signal);
  const b = provider.acquire('attachment', second.signal);
  let firstUpdates = 0;
  a.subscribe(() => {
    firstUpdates++;
  });
  const cancelled = assert.rejects(a.read(), { name: 'AbortError' });
  const reading = b.read();
  await Promise.resolve();
  assert.equal(requests, 1);
  first.abort();
  await cancelled;
  assert.equal(request.aborted, false);
  work.resolve('bytes');
  assert.equal(await reading, 'bytes');
  assert.equal(await b.read(), 'bytes');
  assert.equal(requests, 1);
  assert.equal(firstUpdates, 0);
  assert.throws(() => a.refresh(), { name: 'AbortError' });
  assert.equal(a.getSnapshot(), b.getSnapshot());
  const otherOwner = createResourceProvider(
    { key: (id: string) => id, load: async () => 'other scope' },
    owner.signal,
  );
  assert.equal(await otherOwner.acquire('attachment', owner.signal).read(), 'other scope');
  assert.equal(await b.read(), 'bytes');
  await otherOwner.dispose();
  second.abort();
  assert.equal(request.aborted, true);
  await provider.dispose();
});

test('following a resource identity rejects late results and disposal awaits cancelled work', async () => {
  const owner = new AbortController();
  const first = deferred<string>();
  const second = deferred<string>();
  const requests = new Map<string, AbortSignal>();
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load(id, signal) {
        requests.set(id, signal);
        return id === 'first' ? first.promise : second.promise;
      },
    },
    owner.signal,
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
    owner.signal,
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
  owner.abort();
  await provider.dispose();
  assert.equal(listeners.size, 0);

  const cleanup = deferred<string>();
  const draining = createResourceProvider(
    { key: (id: string) => id, load: () => cleanup.promise },
    new AbortController().signal,
  );
  draining.acquire('pending', new AbortController().signal);
  await Promise.resolve();
  let finished = false;
  const disposed = draining.dispose().then(() => {
    finished = true;
  });
  await Promise.resolve();
  assert.equal(finished, false);
  cleanup.resolve('cancelled');
  await disposed;
  assert.equal(finished, true);
});
