import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { createMiniHarnessServer } from './profile.ts';
import { createFixturePaths, createMockProvider } from './mock-provider.ts';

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

export async function fixture(
  t: TestContext,
  reply?: Parameters<typeof createMockProvider>[0],
  prepare?: (paths: ReturnType<typeof createFixturePaths>['paths']) => void | Promise<void>,
) {
  const mock = await createMockProvider(reply);
  let directory: string | undefined;
  let app: Awaited<ReturnType<typeof createMiniHarnessServer>> | undefined;
  t.after(async () => {
    try {
      await app?.close();
    } finally {
      try {
        await mock.close();
      } finally {
        if (directory) rmSync(directory, { recursive: true, force: true });
      }
    }
  });
  const { root, paths } = createFixturePaths(mock.url);
  directory = root;
  await prepare?.(paths);
  const server = (app = await createMiniHarnessServer(paths));
  const base = 'http://127.0.0.1:' + (await server.listen(0));
  const headers = { Authorization: 'Bearer ' + server.token, 'Content-Type': 'application/json' };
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
  return { mock, paths, root, app: server, request: http, finish, base, headers };
}

/** Existing integration cases edit the new versioned public configuration document. */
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
