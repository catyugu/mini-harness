import { parse } from 'yaml';
import assert from 'node:assert/strict';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import { fixture, editConfiguration } from '../support/api-fixture.ts';

test('the composed browser graph serves its runtime dependencies and excludes server code', async (t) => {
  const { app, base, request } = await fixture(t);
  const { body: snapshot }: { body: BrowserBootstrap } = await request('/bootstrap');
  const mounted = new Map(snapshot.ui.map((entry) => [entry.id, entry]));
  assert.equal(mounted.size, snapshot.ui.length);
  assert.ok(snapshot.ui.length);
  assert.equal(snapshot.errors, undefined);
  const html = await (await fetch(base)).text();
  const sheets = [...html.matchAll(/<link[^>]* rel="stylesheet" href="([^"]+)"/g)].map((match) => match[1]!);
  const sharedCss = await Promise.all(
    sheets.map(async (path) => {
      const response = await fetch(new URL(path, base));
      assert.equal(response.status, 200);
      return { url: response.url, css: await response.text() };
    }),
  );
  const katex = sharedCss.find(({ css }) => css.includes('KaTeX_Main'));
  assert.ok(katex);
  const font = katex.css.match(/url\(['"]?([^'")]+\.woff2)['"]?\)/)?.[1];
  assert.ok(font);
  assert.equal((await fetch(new URL(font, katex.url))).status, 200, font);
  for (const id of ['core:renderer', 'layout', 'conversation', 'session-helper']) {
    assert.ok(app.runtime.loader.get(id)?.active, id);
    assert.ok(mounted.has(id), id);
  }
  assert.ok(app.runtime.loader.get('theme')?.active);
  assert.ok(app.runtime.loader.get('sending-mode')?.active);
  const agent = mounted.get('agent');
  assert.ok(agent);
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
  assert.ok(!(await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
  await app.runtime.configuration.update([{ id: 'ui-files', disabled: false }]);
  assert.ok((await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
  await app.runtime.configuration.update([{ id: 'files-web', disabled: true }]);
  assert.equal(app.runtime.loader.get('files')?.fiber, filesProvider);
  assert.ok(!(await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
  assert.ok(app.runtime.loader.get('ui-files')?.active);
  assert.ok(!app.runtime.ctx.harnessRoutes.has('GET', '/api/workspaces/:id/files/tree'));
  await app.runtime.configuration.update([{ id: 'files-web', disabled: false }]);
  assert.ok((await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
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

  // These files are present in the installed layout but must not be public browser resources.
  for (const asset of [
    '/packages/app/host/src/application.js',
    '/packages/app/host/src/index.js',
    '/packages/client/ui-theme/src/manifest.js',
    '/packages/conversation/sending-mode/src/manifest.js',
    '/packages/platform/src/local-secret.js',
    '/packages/conversation/input/src/prepare.js',
    '/packages/settings/src/server/configuration.js',
    '/packages/transport/src/router.js',
    '/packages/system/terminal/src/server/setup.js',
    '/packages/subagents/src/server/trajectory.js',
    '/vendor/cordis-include/src/index.js',
  ]) {
    assert.ok(existsSync(join('dist', asset.slice(1))), 'Missing private fixture: ' + asset);
    assert.equal((await fetch(base + asset)).status, 404, asset);
  }

  const bootSource = html.match(/<script type="module"[^>]* src="([^"]+)"><\/script>/)?.[1];
  assert.ok(bootSource);
  const boot = new URL(bootSource, base).pathname;
  assert.ok(boot);
  const importMap = html.match(/<script type="importmap" nonce="[^"]+">(.*?)<\/script>/)?.[1];
  assert.ok(importMap);
  const { imports }: { imports: Record<string, string> } = JSON.parse(importMap);
  for (const name of ['react', 'react/jsx-runtime', 'react-dom/client']) assert.ok(imports[name], name);
  assert.ok(Object.keys(imports).every((name) => !name.includes('/plugins/')));
  for (const path of [boot, ...snapshot.ui.map(({ browser }) => browser), ...Object.values(imports)]) {
    assert.equal(new URL(path, base).origin, base);
    const response = await fetch(base + path, { method: 'HEAD' });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/);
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

test('explicit browser module declarations never import browser code in Node and limits external assets to the declared output', async (t) => {
  const { app, base, paths, request } = await fixture(t, undefined, (paths) => {
    const profile = join(paths.home, 'profiles', 'web');
    const plugin = join(profile, 'node_modules', 'asset-fixture');
    const output = join(plugin, 'web-output');
    mkdirSync(output, { recursive: true });
    writeFileSync(
      join(plugin, 'paired.mjs'),
      "export const metadata = { browser: { manifest: 'asset-fixture/client', entry: 'paired.mjs' } }; export function apply() {}",
    );
    writeFileSync(
      join(plugin, 'standalone.mjs'),
      "export const metadata = { browser: { manifest: 'asset-fixture/standalone/client', entry: 'standalone.mjs' } }; export function apply() {}",
    );
    writeFileSync(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'asset-fixture',
        type: 'module',
        exports: {
          '.': './paired.mjs',
          './client': './web-output/manifest.json',
          './standalone': './standalone.mjs',
          './standalone/client': './web-output/manifest.json',
          './invalid': './server.mjs',
          './invalid/client': './web-output/invalid.json',
          './invalid-dependency': './invalid-dependency.mjs',
          './unrelated': './unrelated.mjs',
          './unrelated/client': './web-output/manifest.json',
          './browser-only/client': './web-output/manifest.json',
        },
      }),
    );
    writeFileSync(
      join(plugin, 'server.mjs'),
      "export const metadata = { browser: { manifest: 'asset-fixture/invalid/client', entry: 'missing.mjs' } }; export function apply() {}",
    );
    writeFileSync(join(plugin, 'unrelated.mjs'), 'export function apply() {}');
    writeFileSync(
      join(plugin, 'invalid-dependency.mjs'),
      "export const metadata = { browser: { manifest: './web-output/manifest.json', entry: 'invalid-dependency.mjs' } }; export function apply() {}",
    );
    writeFileSync(join(plugin, 'local.json'), JSON.stringify({ private: true }));
    writeFileSync(join(output, 'paired.mjs'), "import './shared.mjs'; export function apply() {}");
    writeFileSync(join(output, 'shared.mjs'), 'export const value = 1');
    writeFileSync(join(output, 'invalid-dependency.mjs'), 'export function apply() {}');
    writeFileSync(
      join(output, 'standalone.mjs'),
      "import './shared.mjs'; if (!globalThis.document) throw new Error('Browser module imported by Node'); export function apply() {}",
    );
    writeFileSync(join(output, 'palette.css'), 'body { color: red; }');
    writeFileSync(
      join(output, 'manifest.json'),
      JSON.stringify({
        'paired.mjs': { file: 'paired.mjs', isEntry: true, imports: ['shared'], css: ['palette.css'] },
        'standalone.mjs': { file: 'standalone.mjs', isEntry: true, imports: ['shared'] },
        shared: { file: 'shared.mjs' },
        'invalid-dependency.mjs': {
          file: 'invalid-dependency.mjs',
          isEntry: true,
          imports: ['toString'],
        },
      }),
    );
    writeFileSync(join(output, 'private.json'), '{}');
    writeFileSync(
      join(output, 'invalid.json'),
      JSON.stringify({ 'missing.mjs': { file: 'missing.mjs', isEntry: true } }),
    );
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
            { id: 'invalid-dependency', name: 'asset-fixture/invalid-dependency' },
            { id: 'metadata-free', name: './metadata-free.mjs' },
            { id: 'unrelated', name: 'asset-fixture/unrelated' },
            { id: 'browser-only', name: 'asset-fixture/browser-only' },
          ],
        },
      ]),
    );
  });
  const { body: published }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.ok(app.runtime.loader.get('invalid-assets')?.active);
  assert.ok(app.runtime.loader.get('metadata-free')?.active);
  assert.equal(published.errors?.['metadata-free'], undefined);
  assert.ok(app.runtime.loader.get('unrelated')?.active);
  assert.equal(app.runtime.loader.get('browser-only')?.active, false);
  assert.ok(!published.ui.some(({ id }) => id === 'unrelated' || id === 'browser-only'));
  assert.ok(app.runtime.loader.get('standalone')?.active);
  assert.ok(published.errors?.['invalid-assets']);
  assert.match(published.errors?.['invalid-dependency'] ?? '', /Missing Vite chunk: toString/);
  assert.ok(!published.ui.some(({ id }) => id === 'invalid-dependency'));
  assert.equal(
    published.ui.some(({ id }) => id === 'invalid-assets'),
    false,
  );
  for (const id of ['paired', 'standalone']) {
    const entry = published.ui.find((item) => item.id === id);
    assert.ok(entry);
    assert.match(entry.browser, /^\/plugin-assets\//);
    assert.equal((await fetch(base + entry.browser)).status, 200);
    assert.equal(entry.styles?.length, id === 'paired' ? 1 : 0);
    if (entry.styles?.[0]) assert.equal((await fetch(base + entry.styles[0])).status, 200);
    assert.equal((await fetch(new URL('../local.json', base + entry.browser))).status, 404);
    assert.equal((await fetch(new URL('./private.json', base + entry.browser))).status, 404);
  }
  const paired = published.ui.find(({ id }) => id === 'paired')!;
  const externalRoot = join(paths.home, 'profiles', 'web', 'node_modules', 'asset-fixture');
  const sheet = join(externalRoot, 'web-output', 'palette.css');
  const css = readFileSync(sheet);
  unlinkSync(sheet);
  if (process.platform !== 'win32') {
    symlinkSync(join(externalRoot, 'local.json'), sheet);
    assert.equal((await fetch(base + paired.styles[0]!)).status, 404);
    unlinkSync(sheet);
  }
  linkSync(join(externalRoot, 'local.json'), sheet);
  assert.equal((await fetch(base + paired.styles![0])).status, 404);
  unlinkSync(sheet);
  writeFileSync(sheet, css);
  assert.equal((await fetch(base + paired.styles![0])).status, 404, 'stale artifact identity');
  await app.runtime.configuration.update([{ id: 'paired', disabled: true }]);
  await app.runtime.configuration.update([{ id: 'paired', disabled: false }]);
  const republished: BrowserBootstrap = (await request('/bootstrap')).body;
  const latest = republished.ui.find(({ id }) => id === 'paired')!;
  assert.notEqual(latest.browser, paired.browser);
  assert.equal((await fetch(base + latest.styles![0])).status, 200);
  const standalone = republished.ui.find(({ id }) => id === 'standalone')!;
  const response = await request('/settings', 'PATCH', { patches: [{ id: 'standalone', disabled: true }] });
  assert.equal(response.status, 200);
  const unmounted = await request('/bootstrap');
  assert.ok(!unmounted.body.ui.some(({ id }: { id: string }) => id === 'standalone'));
  const shared = new URL('./shared.mjs', base + latest.browser);
  assert.equal((await fetch(base + standalone.browser)).status, 404);
  assert.equal((await fetch(shared)).status, 200);
  await request('/settings', 'PATCH', { patches: [{ id: 'paired', disabled: true }] });
  assert.equal((await fetch(shared)).status, 404);
});
