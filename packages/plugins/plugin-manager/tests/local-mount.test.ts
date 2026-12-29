import { writeClientFixture, installClientFixture, fixture } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('local modules mount and unmount without a separate installer', async (t) => {
  const { paths, request, base } = await fixture(t);
  const folder = join(paths.plugins, 'local-module');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'plugin.js'),
    `
export const inject = ['harnessRoutes'];
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
export function apply(ctx, config) {
  contributeFrontend(ctx, 'browser', 'local-module/frontend/browser');
  ctx.harnessRoutes.raw('POST', '/api/extensions/local-module/echo', async ({ body }) => ({ echo: await body() }));
  if (config.fail) throw new Error('Setup failed after registering a route');
}
`,
  );
  writeClientFixture(folder, 'export function apply() {}');
  installClientFixture(paths, 'local-module');
  const route = '/extensions/local-module/echo';
  const id = 'local-module';
  await request.expect(404, route, 'POST', { value: 1 });
  await request.configure([
    {
      insert: [
        {
          id,
          name: 'local-module',
        },
      ],
    },
  ]);
  const browser = (await request('/bootstrap')).body.ui.find(
    (entry: { id: string }) => entry.id === id,
  ).browser;
  assert.equal((await fetch(base + browser)).status, 200);
  assert.deepEqual((await request(route, 'POST', { value: 1 })).body, { echo: { value: 1 } });
  const failure = await request.configure([{ id: id, config: { fail: true } }], 400);
  assert.match(failure.body.error, /Setup failed after registering a route/);
  assert.deepEqual((await request(route, 'POST', { value: 2 })).body, { echo: { value: 2 } });
  await request.configure([{ id: id, disabled: true }]);
  await request.expect(404, route, 'POST', { value: 2 });
  assert.equal((await fetch(base + browser)).status, 404);
  assert.ok(existsSync(folder));
});
