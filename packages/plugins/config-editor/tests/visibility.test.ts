import { writeClientFixture, installClientFixture, fixture } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

test('browser entries receive and edit only their public configuration', async (t) => {
  const { paths, request } = await fixture(t);
  const folder = join(paths.plugins, 'config-visibility');
  writeClientFixture(folder, 'export default () => {}');
  writeFileSync(
    join(folder, 'plugin.js'),
    "import { defineConfig } from '@catyugu/mini-harness/config-schema';\nimport { readFileSync } from 'node:fs';\nexport const Config = defineConfig(JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8')));\nimport { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';\nexport function apply(ctx) { contributeFrontend(ctx, 'browser', 'config-visibility/frontend/browser'); }\n",
  );
  writeFileSync(
    join(folder, 'schema.json'),
    JSON.stringify({
      type: 'object',
      properties: {
        label: { type: 'string', default: 'Visible', 'x-public': true, 'x-editable': true },
        detail: { type: 'string', default: 'Original' },
        limit: { type: 'integer', default: 30, 'x-public': true, 'x-editable': true },
      },
    }),
  );
  installClientFixture(paths, 'config-visibility');
  await request.configure([
    {
      insert: [
        {
          id: 'config-visibility',
          name: 'config-visibility',
        },
      ],
    },
  ]);
  const path = '/settings/plugins/config-visibility';
  const read = async (target: string) => (await request.expect(200, path + '?target=' + target)).body;
  const write = (status: number, target: string, version: string, config: object) =>
    request.expect(status, path, 'PUT', { target, version, config });
  const visible = { label: 'Visible', limit: 30 };
  const bootstrap = (await request('/bootstrap')).body.settings;
  assert.deepEqual(bootstrap['config-visibility'].config, visible);
  assert.equal(bootstrap.locale.target, 'home');
  await request.expect(404, '/settings');
  await request.configure([{ id: 'config-visibility', config: { detail: 'Host-only data' } }]);
  const current = (await request('/bootstrap')).body;
  assert.doesNotMatch(JSON.stringify(current), /Host-only data/);
  const profile = await read('profile'),
    home = await read('home');
  assert.deepEqual(current.settings['config-visibility'], {
    target: 'profile',
    version: profile.version,
    config: visible,
  });
  assert.notEqual(home.version, profile.version);
  await write(400, 'profile', profile.version, { detail: 'Updated' });
  await write(409, 'home', profile.version, { label: 'Wrong layer' });
  const saved = (await write(200, 'home', home.version, { label: 'Home' })).body;
  assert.deepEqual(saved.override, { label: 'Home' });
  assert.deepEqual(saved.config, { ...visible, label: 'Home' });
  assert.equal((await read('profile')).editable, false);
  await request.expect(200, path, 'DELETE', { target: 'home', version: saved.version });
  const restored = await read('profile');
  assert.equal(restored.editable, true);
  await write(200, 'profile', restored.version, { label: 'Updated' });
  assert.deepEqual((await request('/bootstrap')).body.settings['config-visibility'].config, {
    ...visible,
    label: 'Updated',
  });
});
