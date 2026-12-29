import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { BrowserBootstrap } from '@mini-harness/browser-profile/shared';
import { fixture, editConfiguration } from '@mini-harness/test-support';

test('native configuration rejects a browser settings proposal before publishing or saving it', async (t) => {
  const { app, base, paths, request } = await fixture(t);
  const agent = await editConfiguration(request, 'agent', { maxTurns: 64 });
  assert.equal(agent.status, 200);
  const saved = await editConfiguration(request, 'theme', { appearance: 'dark' });
  assert.equal(saved.status, 200);
  const profileFile = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const previous = readFileSync(profileFile, 'utf8');
  await request.configure(
    [
      { id: 'theme', config: { appearance: 'light' } },
      { id: 'sending-mode', config: { messageMode: 'invalid' } },
    ],
    400,
  );
  assert.equal(readFileSync(profileFile, 'utf8'), previous);
  const webEntry = {
    id: 'missing-web-fixture',
    name: 'missing-web-fixture/frontend/browser',
    runtime: 'browser',
  };
  await request.configure([{ insert: [{ ...webEntry, inject: ['missing'] }] }], 400);
  assert.equal(readFileSync(profileFile, 'utf8'), previous);
  assert.match(await (await fetch(base)).text(), /<html lang="en" data-theme="dark">/);
  const { body: published }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.equal(published.errors, undefined);
  assert.deepEqual(published.settings.agent?.config, { maxTurns: 64 });
  assert.deepEqual(published.settings.theme?.config, { appearance: 'dark' });
  assert.deepEqual(published.settings['sending-mode']?.config, {
    messageMode: 'interrupt',
  });
  assert.deepEqual(app.runtime.settings.plugins.find(({ id }) => id === 'theme')?.config, {
    appearance: 'dark',
  });
  await request.configure([{ insert: [webEntry] }]);
  assert.match(readFileSync(profileFile, 'utf8'), /missing-web-fixture/);
  const { body: afterCommit }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.match(afterCommit.errors?.[webEntry.id] ?? '', /missing-web-fixture/);
  assert.ok(!afterCommit.ui.some(({ id }) => id === webEntry.id));
  const { body: catalog } = await request('/plugins');
  assert.equal(catalog.find(({ id }: { id: string }) => id === webEntry.id)?.state, 'declared');
});
