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
  for (const id of ['core:renderer', 'layout', 'conversation', 'session-helper', 'workspace-web']) {
    assert.ok(app.runtime.loader.get(id)?.active, id);
    assert.ok(mounted.has(id), id);
  }
  assert.equal(app.runtime.loader.get('ui-workspaces'), undefined);
  assert.ok(app.runtime.loader.get('theme')?.active);
  assert.ok(app.runtime.loader.get('sending-mode')?.active);
  const agent = mounted.get('agent');
  assert.ok(agent);
  assert.deepEqual(snapshot.settings.agent?.config, { maxTurns: 128 });
  assert.deepEqual(snapshot.settings.theme?.config, { appearance: 'system' });
  assert.deepEqual(snapshot.settings['sending-mode']?.config, { messageMode: 'interrupt' });
  const files = mounted.get('ui-files');
  assert.ok(files);
  const filesService = snapshot.services.find(({ key }) =>
    key.startsWith('remote:@catyugu/mini-harness/files:1:'),
  );
  assert.ok(filesService);
  const filesProvider = app.runtime.loader.get('files')?.fiber;
  assert.ok(filesProvider);
  const filesApi = app.runtime.loader.get('files-web')?.fiber;
  assert.ok(filesApi);
  await app.runtime.configuration.update([{ id: 'ui-files', disabled: true }]);
  assert.equal(app.runtime.loader.get('files-web')?.fiber, filesApi);
  const { body: independentFiles }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.deepEqual(
    independentFiles.services.find(({ key }) => key === filesService.key),
    filesService,
  );
  assert.ok(!(await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
  // Compose an independently selected built-in contribution without changing the shipping build.
  await app.runtime.configuration.update([
    {
      insert: [
        {
          id: 'optional-files',
          name: '@catyugu/mini-harness/web-app/frontend',
          config: {
            module: '@catyugu/mini-harness/client-files',
          },
        },
      ],
    },
  ]);
  const optional = (await request('/bootstrap')).body.ui.find(
    ({ id }: { id: string }) => id === 'optional-files',
  );
  assert.equal(optional?.browser, files.browser);
  await app.runtime.configuration.update([{ id: 'optional-files', disabled: true }]);
  await app.runtime.configuration.update([{ id: 'ui-files', disabled: false }]);
  assert.ok((await request('/bootstrap')).body.ui.some(({ id }: { id: string }) => id === 'ui-files'));
  await app.runtime.configuration.update([{ id: 'files-web', disabled: true }]);
  assert.equal(app.runtime.loader.get('files')?.fiber, filesProvider);
  const missing: BrowserBootstrap = (await request('/bootstrap')).body;
  assert.ok(missing.ui.some(({ id }) => id === 'ui-files'));
  assert.ok(!missing.services.some(({ key }) => key === filesService.key));
  assert.ok(app.runtime.loader.get('ui-files')?.active);
  await app.runtime.configuration.update([{ id: 'files-web', disabled: false }]);
  const restored: BrowserBootstrap = (await request('/bootstrap')).body;
  const replacement = restored.services.find(({ key }) => key === filesService.key);
  assert.ok(replacement);
  assert.notEqual(replacement.provider, filesService.provider);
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
    '/packages/system/terminal/src/server/tools.js',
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
  assert.ok(changed.ui.some(({ id }) => id === 'ui-files'));
  assert.ok(!changed.services.some(({ key }) => key.startsWith('remote:@catyugu/mini-harness/files:1:')));
  assert.equal((await fetch(base + files.browser)).status, 200);
  assert.equal((await fetch(base + declaredStyle)).status, 200);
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
  const module = '@catyugu/mini-harness/ui-layout/frontend/web';
  for (const config of [
    { module, services: [] },
    { module, entries: {} },
  ]) {
    const rejected = await request('/settings', 'PATCH', { patches: [{ id: 'layout', config }] });
    assert.equal(rejected.status, 400);
  }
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
      "import { contributeFrontend } from '@catyugu/mini-harness/platform/modules'; export function apply(ctx) { contributeFrontend(ctx, 'web', 'asset-fixture/frontend/web'); }",
    );
    writeFileSync(
      join(plugin, 'standalone.mjs'),
      "import { contributeFrontend } from '@catyugu/mini-harness/platform/modules'; export function apply(ctx) { contributeFrontend(ctx, 'web', './web-output/standalone.mjs'); }",
    );
    writeFileSync(
      join(plugin, 'package.json'),
      JSON.stringify({
        name: 'asset-fixture',
        type: 'module',
        exports: {
          '.': './paired.mjs',
          './frontend/web': './web-output/paired.mjs',
          './standalone': './standalone.mjs',
          './dependent': './dependent.mjs',
          './locale/en.json': './locale.json',
          './standalone/frontend/web': './web-output/standalone.mjs',
          './invalid': './server.mjs',
          './invalid/frontend/web': './web-output/missing.mjs',
          './unrelated': './unrelated.mjs',
          './browser-only/frontend/web': './web-output/standalone.mjs',
        },
      }),
    );
    writeFileSync(
      join(plugin, 'server.mjs'),
      "import { contributeFrontend } from '@catyugu/mini-harness/platform/modules'; export function apply(ctx) { contributeFrontend(ctx, 'web', 'asset-fixture/invalid/frontend/web'); }",
    );
    writeFileSync(join(plugin, 'unrelated.mjs'), 'export function apply() {}');
    writeFileSync(
      join(plugin, 'dependent.mjs'),
      "import { contributeFrontend } from '@catyugu/mini-harness/platform/modules'; export function apply(ctx) { contributeFrontend(ctx, 'web', 'frontend-dependency/frontend/web'); }",
    );
    writeFileSync(
      join(plugin, 'locale.json'),
      JSON.stringify({ meta: { 'asset-fixture': { title: 'Asset fixture' } } }),
    );
    for (const [environment, origin] of [
      [profile, 'profile'],
      [plugin, 'nested'],
    ] as const) {
      const directory = join(environment, 'node_modules', 'frontend-dependency');
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'package.json'),
        JSON.stringify({
          name: 'frontend-dependency',
          type: 'module',
          exports: { './frontend/web': { node: './private.js', browser: './web.js' } },
        }),
      );
      writeFileSync(
        join(directory, 'web.js'),
        `export const origin = '${origin}'; export function apply() {}`,
      );
      writeFileSync(
        join(directory, 'manifest.json'),
        JSON.stringify({ web: { file: 'web.js', isEntry: true } }),
      );
    }
    writeFileSync(
      join(paths.home, 'cordis.patch.yml'),
      JSON.stringify([{ insert: [{ id: 'home-fixture', name: 'asset-fixture', disabled: true }] }]),
    );
    writeFileSync(join(plugin, 'local.json'), JSON.stringify({ private: true }));
    writeFileSync(join(output, 'paired.mjs'), 'export function apply() {}');
    writeFileSync(
      join(output, 'standalone.mjs'),
      "if (!globalThis.document) throw new Error('Browser module imported by Node'); export function apply() {}",
    );
    writeFileSync(join(output, 'palette.css'), 'body { color: red; }');
    writeFileSync(
      join(output, 'manifest.json'),
      JSON.stringify({
        'paired.mjs': { file: 'paired.mjs', isEntry: true, css: ['palette.css'] },
        'standalone.mjs': { file: 'standalone.mjs', isEntry: true },
      }),
    );
    writeFileSync(join(output, 'private.json'), '{}');
    writeFileSync(join(profile, 'metadata-free.mjs'), 'export function apply() {}');
    const file = join(profile, 'cordis.patch.yml');
    writeFileSync(
      file,
      JSON.stringify([
        ...parse(readFileSync(file, 'utf8')),
        { id: 'layout', config: { module: 'frontend-dependency/frontend/web' } },
        {
          insert: [
            { id: 'standalone', name: 'asset-fixture/standalone' },
            { id: 'paired', name: 'asset-fixture' },
            { id: 'dependent', name: 'asset-fixture/dependent' },
            { id: 'invalid-assets', name: 'asset-fixture/invalid' },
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
  const nested = published.ui.find(({ id }) => id === 'dependent');
  const selected = published.ui.find(({ id }) => id === 'layout');
  assert.ok(nested && selected);
  assert.notEqual(nested.browser, selected.browser);
  assert.match(await (await fetch(base + nested.browser)).text(), /origin = 'nested'/);
  assert.match(await (await fetch(base + selected.browser)).text(), /origin = 'profile'/);
  const catalog = (await request('/plugins')).body.find(({ id }: { id: string }) => id === 'home-fixture');
  assert.equal(catalog?.title, 'Asset fixture');
  assert.equal(catalog?.state, 'disabled');
  assert.ok(app.runtime.loader.get('metadata-free')?.active);
  assert.equal(published.errors?.['metadata-free'], undefined);
  assert.ok(app.runtime.loader.get('unrelated')?.active);
  assert.equal(app.runtime.loader.get('browser-only')?.active, false);
  assert.ok(!published.ui.some(({ id }) => id === 'unrelated' || id === 'browser-only'));
  assert.ok(app.runtime.loader.get('standalone')?.active);
  assert.ok(published.errors?.['invalid-assets']);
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
    assert.equal((await fetch(new URL('./manifest.json', base + entry.browser))).status, 404);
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
  // The paired entry still owns this output tree and can import its relative chunks.
  assert.equal((await fetch(base + standalone.browser)).status, 200);
  await request('/settings', 'PATCH', { patches: [{ id: 'paired', disabled: true }] });
  assert.equal((await fetch(base + standalone.browser)).status, 404);
});

function writeSharedLibrary(directory: string, version: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      name: 'shared-fixture',
      version,
      type: 'module',
      exports: {
        './library': { browser: './library.js' },
      },
    }),
  );
  writeFileSync(join(directory, 'library.js'), 'export const state = {};');
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({
      'library.ts': { name: 'shared-fixture/library', file: 'library.js', isEntry: true },
    }),
  );
}

test('shared browser composition rejects conflicting package identities and missing manifests', async (t) => {
  for (const missing of [false, true]) {
    await assert.rejects(
      fixture(t, undefined, (paths) => {
        const profile = join(paths.home, 'profiles', 'web');
        const provider = join(profile, 'node_modules', 'shared-fixture');
        const second = join(profile, 'node_modules', 'other-shared-fixture');
        writeSharedLibrary(provider, '1.0.0');
        writeSharedLibrary(second, '2.0.0');
        const file = join(profile, 'cordis.patch.yml');
        writeFileSync(
          file,
          JSON.stringify([
            ...parse(readFileSync(file, 'utf8')),
            {
              id: 'core:web-server',
              config: {
                port: 3837,
                libraries: [
                  'shared-fixture/library',
                  missing ? 'not-installed/library' : 'other-shared-fixture/library',
                ],
              },
            },
          ]),
        );
      }),
      missing ? /not-installed/ : /Conflicting browser package providers: shared-fixture/,
    );
  }
});

test('a frontend cannot resolve an incompatible installed instance of a shared dependency', async (t) => {
  const { request, base } = await fixture(t, undefined, (paths) => {
    const profile = join(paths.home, 'profiles', 'web');
    const provider = join(profile, 'node_modules', 'shared-fixture');
    const consumer = join(profile, 'node_modules', 'consumer-fixture');
    writeSharedLibrary(provider, '1.0.0');
    writeSharedLibrary(join(consumer, 'node_modules', 'shared-fixture'), '2.0.0');
    writeFileSync(
      join(consumer, 'package.json'),
      JSON.stringify({
        name: 'consumer-fixture',
        type: 'module',
        dependencies: { 'shared-fixture': '^2.0.0' },
        exports: { './frontend/web': './entry.js' },
      }),
    );
    writeFileSync(
      join(consumer, 'entry.js'),
      "import { state } from 'shared-fixture/library'; export { state };",
    );
    writeFileSync(
      join(consumer, 'manifest.json'),
      JSON.stringify({ entry: { file: 'entry.js', isEntry: true } }),
    );
    const file = join(profile, 'cordis.patch.yml');
    writeFileSync(
      file,
      JSON.stringify([
        ...parse(readFileSync(file, 'utf8')),
        { id: 'core:web-server', config: { port: 3837, libraries: ['shared-fixture/library'] } },
        {
          insert: [
            {
              id: 'conflicting-consumer',
              name: '@catyugu/mini-harness/web-app/frontend',
              config: { module: 'consumer-fixture/frontend/web' },
            },
          ],
        },
      ]),
    );
  });
  const { body: snapshot }: { body: BrowserBootstrap } = await request('/bootstrap');
  assert.match(
    snapshot.errors?.['conflicting-consumer'] ?? '',
    /Browser dependency resolves to a different package: shared-fixture/,
  );
  assert.ok(!snapshot.ui.some(({ id }) => id === 'conflicting-consumer'));
  const html = await (await fetch(base)).text();
  const importMap = html.match(/<script type="importmap" nonce="[^"]+">(.*?)<\/script>/)?.[1];
  assert.ok(importMap);
  const { imports }: { imports: Record<string, string> } = JSON.parse(importMap);
  assert.ok(imports['shared-fixture/library']);
  assert.equal((await fetch(base + imports['shared-fixture/library'])).status, 200);
});
