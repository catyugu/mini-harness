import { parse } from 'yaml';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import { moduleReferences } from '../../scripts/module-references.ts';
import { fixture, editConfiguration } from '../support/api-fixture.ts';

test('the composed browser graph serves its runtime dependencies and excludes server code', async (t) => {
  const { app, base, request } = await fixture(t);
  const { body: snapshot }: { body: BrowserBootstrap } = await request('/bootstrap');
  const mounted = new Map(snapshot.ui.map((entry) => [entry.id, entry]));
  assert.equal(mounted.size, snapshot.ui.length);
  assert.ok(snapshot.ui.length);
  assert.equal(snapshot.errors, undefined);
  assert.deepEqual(
    mounted.get('core:components')?.styles?.map((path) => path.split('/').at(-1)),
    [
      'button.css',
      'field.css',
      'dialog.css',
      'feedback.css',
      'selection.css',
      'popover.css',
      'disclosure.css',
      'actions.css',
      'code.css',
    ],
  );
  assert.deepEqual(
    mounted.get('core:markdown')?.styles?.map((path) => path.split('/').at(-1)),
    ['style.css', 'katex.min.css'],
  );
  for (const id of [
    'core:slots',
    'core:components',
    'core:markdown',
    'layout',
    'conversation',
    'session-helper',
  ]) {
    assert.ok(app.runtime.loader.get(id)?.active, id);
    assert.ok(mounted.has(id), id);
  }
  assert.ok(app.runtime.loader.get('theme')?.active);
  assert.ok(app.runtime.loader.get('sending-mode')?.active);
  const agent = mounted.get('agent');
  assert.match(agent?.browser ?? '', /^\/packages\//);
  assert.deepEqual(snapshot.settings.agent?.config, { maxTurns: 128 });
  assert.deepEqual(snapshot.settings.theme?.config, { appearance: 'system' });
  assert.deepEqual(snapshot.settings['sending-mode']?.config, { messageMode: 'interrupt' });
  const files = mounted.get('ui-files');
  assert.ok(files);
  const filesProvider = app.runtime.loader.get('files')?.fiber;
  assert.ok(filesProvider);
  const filesApi = app.runtime.loader.get('files-web')?.fiber;
  assert.ok(filesApi);
  await app.runtime.configuration.update([{ id: 'ui-files', disabled: true }]);
  assert.equal(app.runtime.loader.get('files-web')?.fiber, filesApi);
  assert.ok(app.runtime.ctx.harnessRoutes.has('GET', '/api/workspaces/:id/files/tree'));
  assert.ok(!app.runtime.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'ui-files'));
  await app.runtime.configuration.update([{ id: 'ui-files', disabled: false }]);
  assert.ok(app.runtime.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'ui-files'));
  await app.runtime.configuration.update([{ id: 'files-web', disabled: true }]);
  assert.equal(app.runtime.loader.get('files')?.fiber, filesProvider);
  assert.ok(!app.runtime.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'ui-files'));
  assert.ok(app.runtime.loader.get('ui-files')?.active);
  assert.ok(!app.runtime.ctx.harnessRoutes.has('GET', '/api/workspaces/:id/files/tree'));
  await app.runtime.configuration.update([{ id: 'files-web', disabled: false }]);
  assert.ok(app.runtime.ctx.harnessGateway.bootstrap().ui.some(({ id }) => id === 'ui-files'));
  const terminalOwner = app.runtime.loader.get('terminal')?.fiber;
  assert.ok(terminalOwner);
  await app.runtime.configuration.update([{ id: 'ui-terminal', disabled: true }]);
  const independent = await editConfiguration(request, 'terminal', { timeoutMs: 60000 });
  assert.equal(independent.status, 200);
  assert.equal(independent.body.config.timeoutMs, 60000);
  assert.ok(!(await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-terminal'));
  assert.ok(app.runtime.loader.get('terminal')?.active);
  await app.runtime.configuration.update([{ id: 'ui-terminal', disabled: false }]);
  const declaredStyle = files.styles?.[0];
  assert.ok(declaredStyle);
  assert.equal((await fetch(base + declaredStyle)).status, 200);
  const symbols = base + '/packages/client/ui-components/src/browser/symbols/';
  const manifest = await fetch(symbols + 'symbol-icon-theme.json');
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type') ?? '', /^application\/json/);
  const icons: { file: string; folder: string; iconDefinitions: Record<string, { iconPath: string }> } =
    await manifest.json();
  for (const name of [icons.file, icons.folder]) {
    const definition = icons.iconDefinitions[name];
    assert.ok(definition);
    const image = await fetch(new URL(definition.iconPath, symbols));
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type') ?? '', /^image\/svg\+xml/);
    assert.match(await image.text(), /<svg[\s>]/);
  }

  for (const asset of [
    '/vendor/react/imports.json',
    '/packages/client/ui-components/src/browser/symbols/LICENSE',
    '/packages/client/ui-components/src/browser/setup.js.styles.json',
    '/packages/app/host/src/application.js',
    '/packages/client/ui-theme/src/manifest.js',
    '/packages/client/conversation/src/manifest.js',
    '/packages/client/ui-layout/src/manifest.js',
    '/packages/conversation/sending-mode/src/manifest.js',
    '/packages/platform/src/local-secret.js',
    '/packages/conversation/input/src/prepare.js',
    '/packages/settings/src/server/manager.js',
    '/packages/transport/src/router.js',
    '/packages/system/terminal/src/server/setup.js',
    '/packages/subagents/src/server/delegation.js',
    '/packages/session/sessions/tests/log.test.js',
  ])
    assert.equal((await fetch(base + asset)).status, 404, asset);

  const html = await (await fetch(base)).text();
  const boot = html.match(/<script type="module" src="([^"]+)"><\/script>/)?.[1];
  assert.ok(boot);
  const importMap = html.match(/<script type="importmap" nonce="[^"]+">(.*?)<\/script>/)?.[1];
  assert.ok(importMap);
  const { imports }: { imports: Record<string, string> } = JSON.parse(importMap);
  const runtime = ['react', 'react/jsx-runtime', 'react-dom/client'];
  const pending = [boot];
  for (const name of runtime) {
    const path = imports[name];
    assert.ok(path, name);
    assert.match(path, /^\/vendor\/react\//);
    pending.push(path);
  }
  for (const { browser } of snapshot.ui) pending.push(browser);
  const seenModules = new Set<string>();
  for (const path of pending) {
    if (seenModules.has(path)) continue;
    seenModules.add(path);
    const response = await fetch(base + path);
    assert.equal(response.status, 200, 'Missing browser module: ' + path);
    const source = ts.createSourceFile(
      path,
      await response.text(),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    for (const { literal, typeOnly } of moduleReferences(source)) {
      if (typeOnly) continue;
      const specifier = Object.hasOwn(imports, literal.text) ? imports[literal.text] : literal.text;
      assert.ok(specifier);
      assert.ok(
        specifier.startsWith('.') || specifier.startsWith('/'),
        'Unbundled browser import in ' + path + ': ' + literal.text,
      );
      const target = new URL(specifier, response.url);
      assert.equal(target.origin, base, 'Browser module has an off-origin import: ' + path);
      pending.push(target.pathname);
    }
  }

  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          { id: 'files', disabled: true },
          { id: 'terminal', disabled: false },
        ],
      })
    ).status,
    200,
  );
  const { body: changed }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.equal(
    changed.ui.some(({ id }) => id === 'ui-files'),
    false,
  );
  assert.equal((await fetch(base + files.browser)).status, 200);
  assert.equal((await fetch(base + declaredStyle)).status, 404);
  const terminal = changed.ui.find(({ id }) => id === 'ui-terminal');
  assert.ok(terminal);
  assert.equal((await fetch(base + terminal.browser)).status, 200);
  const conversation = changed.ui.find(({ id }) => id === 'conversation');
  assert.ok(conversation);
  const conversationStyle = conversation?.styles?.[0];
  assert.ok(conversationStyle);
  const sheet = await fetch(base + conversationStyle);
  assert.equal(sheet.status, 200);
  assert.match(sheet.headers.get('content-type') ?? '', /^text\/css/);
  assert.equal(
    (await request('/settings', 'PATCH', { patches: [{ id: 'terminal', disabled: true }] })).status,
    200,
  );
  assert.equal((await fetch(base + conversationStyle)).status, 200);
});

test('native configuration rejects a browser settings proposal before publishing or saving it', async (t) => {
  const { app, base, paths, request } = await fixture(t);
  const agent = await editConfiguration(request, 'agent', { maxTurns: 64 });
  assert.equal(agent.status, 200);
  const saved = await editConfiguration(request, 'theme', { appearance: 'dark' });
  assert.equal(saved.status, 200);
  const profileFile = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const previous = readFileSync(profileFile, 'utf8');
  const rejected = await request('/settings', 'PATCH', {
    patches: [
      { id: 'theme', config: { appearance: 'light' } },
      { id: 'sending-mode', config: { messageMode: 'invalid' } },
    ],
  });
  assert.equal(rejected.status, 400);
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
});

test('client export discovery never imports browser code in Node and limits external assets to the declared output', async (t) => {
  const { app, base, request } = await fixture(t, undefined, (paths) => {
    const profile = join(paths.home, 'profiles', 'web');
    const plugin = join(profile, 'node_modules', 'asset-fixture');
    const output = join(plugin, 'web');
    mkdirSync(output, { recursive: true });
    writeFileSync(join(plugin, 'paired.mjs'), 'export function apply() {}');
    writeFileSync(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'asset-fixture',
        type: 'module',
        exports: {
          '.': './paired.mjs',
          './client': './web/paired.mjs',
          './standalone': './paired.mjs',
          './standalone/client': './web/standalone.mjs',
          './invalid': './server.mjs',
          './invalid/client': './web/missing.mjs',
        },
      }),
    );
    writeFileSync(join(plugin, 'server.mjs'), 'export function apply() {}');
    writeFileSync(join(plugin, 'local.json'), JSON.stringify({ private: true }));
    writeFileSync(
      join(plugin, 'plugin.json'),
      JSON.stringify({
        browserDirectory: 'web',
        browserStyles: ['web/style.css'],
      }),
    );
    writeFileSync(join(output, 'paired.mjs'), 'export function apply() {}');
    writeFileSync(
      join(output, 'standalone.mjs'),
      "if (!globalThis.document) throw new Error('Browser module imported by Node'); export function apply() {}",
    );
    writeFileSync(join(output, 'style.css'), 'body { color: red; }');
    writeFileSync(join(profile, 'metadata-free.mjs'), 'export function apply() {}');
    const file = join(profile, 'cordis.patch.yml');
    writeFileSync(
      file,
      JSON.stringify([
        ...parse(readFileSync(file, 'utf8')),
        {
          insert: [
            { id: 'standalone', name: 'asset-fixture/standalone' },
            { id: 'paired', name: 'asset-fixture' },
            { id: 'invalid-assets', name: 'asset-fixture/invalid' },
            { id: 'metadata-free', name: './metadata-free.mjs' },
          ],
        },
      ]),
    );
  });
  const { body: published }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.ok(app.runtime.loader.get('invalid-assets')?.active);
  assert.ok(app.runtime.loader.get('metadata-free')?.active);
  assert.equal(published.errors?.['metadata-free'], undefined);
  assert.ok(app.runtime.loader.get('standalone')?.active);
  assert.ok(published.errors?.['invalid-assets']);
  assert.equal(
    published.ui.some(({ id }) => id === 'invalid-assets'),
    false,
  );
  for (const id of ['paired', 'standalone']) {
    const entry = published.ui.find((item) => item.id === id);
    assert.ok(entry);
    assert.match(entry.browser, new RegExp('^/plugin-assets/' + id + '/'));
    assert.equal((await fetch(base + entry.browser)).status, 200);
    assert.equal(entry.styles?.length, 1);
    assert.equal((await fetch(base + entry.styles![0])).status, 200);
    assert.equal((await fetch(new URL('../local.json', base + entry.browser))).status, 404);
  }
  const standalone = published.ui.find(({ id }) => id === 'standalone')!;
  const response = await request('/settings', 'PATCH', { patches: [{ id: 'standalone', disabled: true }] });
  assert.equal(response.status, 200);
  assert.equal((await fetch(base + standalone.browser)).status, 404);
});
