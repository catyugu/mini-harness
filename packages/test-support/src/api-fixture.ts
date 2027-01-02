import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { MiniHarnessRuntime } from './profile.ts';
import { createTestHome } from './mock-provider.ts';

export async function expectStatus<T extends { status: number; body: unknown }>(
  reply: Promise<T>,
  status = 200,
) {
  const response = await reply;
  if (response.status !== status) assert.equal(response.status, status, JSON.stringify(response.body));
  return response;
}

export async function waitUntil<T>(read: () => T | Promise<T>, accept: (value: T) => boolean) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read();
    if (accept(value)) return value;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('Timed out waiting for operation');
}

/** Own a fresh Home and an initially stopped Profile, including cleanup after failed startup. */
export async function profileFixture(
  t: Pick<TestContext, 'after'>,
  reply?: Parameters<typeof createTestHome>[0],
) {
  const home = await createTestHome(reply);
  const runtime = new MiniHarnessRuntime(home.paths);
  t.after(async () => {
    try {
      await runtime.stop();
    } finally {
      await home.close();
    }
  });
  return { ...home, runtime };
}

/** Start a web Profile against the local model. The test owns teardown, including failed setup. */
export async function fixture(
  t: Pick<TestContext, 'after'>,
  reply?: Parameters<typeof createTestHome>[0],
  prepare?: (paths: Awaited<ReturnType<typeof createTestHome>>['paths']) => void | Promise<void>,
) {
  const { root, paths, mock, runtime } = await profileFixture(t, reply);
  await prepare?.(paths);
  const app = await runtime.start();
  const base = 'http://127.0.0.1:' + (await app.listen(0));
  const headers = { Authorization: 'Bearer ' + app.token, 'Content-Type': 'application/json' };
  const request = async (
    path: string,
    method = 'GET',
    body?: unknown,
    extra: Record<string, string> = {},
  ) => {
    const response = await fetch(base + '/api' + path, {
      method,
      headers: { ...headers, ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const finish = (id: string) =>
    waitUntil(
      () => request('/sessions/' + id + '/history'),
      ({ body }) => ['completed', 'failed', 'cancelled'].includes(body.run?.state),
    );
  const http = Object.assign(request, {
    configure: (patches: unknown, status = 200) =>
      expectStatus(request('/settings', 'PATCH', { patches }), status),
    expect: (status: number, ...args: Parameters<typeof request>) => expectStatus(request(...args), status),
  });
  return { mock, paths, root, app, ctx: app.runtime.ctx, request: http, finish, base, headers };
}

/** Update a plugin using the current version of its public configuration. */
export async function editConfiguration(
  request: Awaited<ReturnType<typeof fixture>>['request'],
  id: string,
  fields: Record<string, unknown>,
) {
  const path = '/settings/plugins/' + encodeURIComponent(id);
  const current = await request(path + '?target=profile');
  if (current.status !== 200) return current;
  return request(path, 'PUT', {
    target: 'profile',
    version: current.body.version,
    config: { ...current.body.config, ...fields },
  });
}
