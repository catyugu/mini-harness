import { scopeComposition } from '../../test/support/profile.ts';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { moduleReferences } from '@mini-harness/build/assembly';
import { execFile as exec } from 'node:child_process';
import { access, cp, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { checkPackage, checkWeb, npm, type InstalledPackage } from '../../scripts/check-package.ts';
import { parseNpmPackResult } from '../../scripts/npm-pack.ts';
import { readEventsUntil } from '../../test/support/runs.ts';
import { isRunning, type SessionSnapshot } from '@mini-harness/conversation/stream';

const execFile = promisify(exec);
const tsc = resolve('node_modules/typescript/bin/tsc');
const mathPrompt = 'Render the installed fraction';

async function bundleClient(directory: string, entries: Record<string, string>) {
  await writeFile(
    join(directory, 'vite.config.mjs'),
    'import { browserLibrary } from "@catyugu/mini-harness/build";\n' +
      'export default browserLibrary(' +
      JSON.stringify(entries) +
      ');\n',
  );
  await execFile(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], { cwd: directory });
}

async function checkExamples(installation: InstalledPackage) {
  const { work, installed, name, published, version, paths, cli } = installation;
  const examples = join(installed, 'plugin-examples');
  const buildExample = async (id: string) => {
    const directory = join(examples, id);
    await cp(join(published, 'examples', id), directory, { recursive: true });
    await npm(['run', 'build'], { cwd: directory });
    return parseNpmPackResult(
      (await npm(['pack', '--json', '--pack-destination', work], { cwd: directory })).stdout,
    );
  };
  const notesPack = await buildExample('task-notes');
  const greetingPack = await buildExample('greeting-service');
  const modelPack = await buildExample('model-provider');
  const workbenchPack = await buildExample('workbench');

  // Independently published shared ESM library and consumer. Neither is a workspace package.
  const providerName = 'mini-harness-example-shared-provider';
  const consumerName = 'mini-harness-example-shared-consumer';
  const providerDirectory = join(examples, 'shared-provider');
  const consumerDirectory = join(examples, 'shared-consumer');
  const sharedSpecifier = providerName + '/library';
  await mkdir(providerDirectory);
  await mkdir(consumerDirectory);
  const sharedPackage = {
    version: '1.0.0',
    type: 'module',
    peerDependencies: { [name]: '^' + version },
  };
  await writeFile(
    join(providerDirectory, 'package.json'),
    JSON.stringify({
      ...sharedPackage,
      name: providerName,
    }),
  );
  await writeFile(
    join(providerDirectory, 'library.ts'),
    `
    import type {} from '@catyugu/mini-harness/cordis';
    import './shared.css';
    export const shared = { value: 0 };
    declare module '@catyugu/mini-harness/cordis' {
      interface Context { sharedFixture: typeof shared }
    }
  `,
  );
  await writeFile(join(providerDirectory, 'shared.css'), '.shared-fixture { color: rgb(3, 2, 1); }');
  await writeFile(
    join(providerDirectory, 'web.ts'),
    `
    import type { Context } from '@catyugu/mini-harness/cordis';
    import { shared } from './library.ts';
    export const provide = ['sharedFixture'];
    export function apply(ctx: Context) { ctx.provide('sharedFixture', shared); }
  `,
  );
  const strict = ['--strict', '--target', 'ES2022', '--module', 'NodeNext', '--allowImportingTsExtensions'];
  await execFile(
    process.execPath,
    [tsc, ...strict, '--declaration', '--emitDeclarationOnly', '--outDir', 'types', 'library.ts', 'web.ts'],
    { cwd: providerDirectory },
  );
  await bundleClient(providerDirectory, { library: './library.ts', browser: './web.ts' });
  const firstBuild = await readFile(join(providerDirectory, 'dist/browser/manifest.json'), 'utf8');
  await writeFile(join(providerDirectory, 'shared.css'), '.shared-fixture { color: rgb(1, 2, 3); }');
  await bundleClient(providerDirectory, { library: './library.ts', browser: './web.ts' });
  assert.notEqual(
    await readFile(join(providerDirectory, 'dist/browser/manifest.json'), 'utf8'),
    firstBuild,
  );
  await rename(join(providerDirectory, 'dist/browser'), join(providerDirectory, 'published-assets'));
  await rename(join(providerDirectory, 'types'), join(providerDirectory, 'declarations'));
  await writeFile(
    join(providerDirectory, 'package.json'),
    JSON.stringify({
      ...sharedPackage,
      name: providerName,
      exports: {
        './library': {
          types: './declarations/library.d.ts',
          browser: './published-assets/library.js',
        },
        './frontend/browser': { browser: './published-assets/browser.js' },
        './files': './files.js',
      },
      files: ['declarations/', 'published-assets/', 'files.js'],
    }),
  );
  await writeFile(
    join(providerDirectory, 'files.ts'),
    `
    import type { Context } from '@catyugu/mini-harness/cordis';
    import type { RoutePort } from '@catyugu/mini-harness/transport';
    import type { WorkspacePort } from '@catyugu/mini-harness/workspaces';
    import { filesRemote, type FilesPort } from '@catyugu/mini-harness/files';
    export const inject = ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'];
    export function apply(ctx: Context) {
      const routes: RoutePort = ctx.harnessRoutes;
      const workspaces: WorkspacePort = ctx.harnessWorkspaces;
      const files: FilesPort = ctx.harnessFiles;
      routes.expose(filesRemote, {
        tree: async ({ id, sessionId, path = '.' }, { signal }) =>
          files.tree(await workspaces.files(id, sessionId ?? null, signal), path),
        search: async ({ id, sessionId, q = '' }, { signal }) =>
          files.search(await workspaces.files(id, sessionId ?? null, signal), q, signal),
      });
    }
    `,
  );
  await execFile(process.execPath, [tsc, ...strict.slice(0, -1), 'files.ts'], {
    cwd: providerDirectory,
  });
  const providerPack = parseNpmPackResult(
    (await npm(['pack', '--json', '--pack-destination', work], { cwd: providerDirectory })).stdout,
  );
  await npm(
    [
      'install',
      '--no-save',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--prefer-offline',
      join(work, providerPack.filename),
      join(work, greetingPack.filename),
    ],
    { cwd: installed, timeout: 240000 },
  );
  await writeFile(
    join(consumerDirectory, 'package.json'),
    JSON.stringify({
      ...sharedPackage,
      name: consumerName,
      devDependencies: { [greetingPack.name]: '1.0.0' },
      peerDependencies: { ...sharedPackage.peerDependencies, [providerName]: '1.0.0', react: '^19.0.0' },
      exports: {
        './frontend/browser': { browser: './dist/browser/browser.js' },
      },
      files: ['dist/browser/'],
    }),
  );
  await writeFile(
    join(consumerDirectory, 'web.tsx'),
    `
    import type { Context } from '@catyugu/mini-harness/cordis';
    import type {} from '@catyugu/mini-harness/ui-layout';
    import { useState } from 'react';
    import { shared } from '${sharedSpecifier}';
    import type { SlotPort } from '@catyugu/mini-harness/ui-slots';
    import { filesRemote } from '@catyugu/mini-harness/files';
    import { workspaceRemote } from '@catyugu/mini-harness/workspaces';
    import { greetingRemote } from '${greetingPack.name}/remote';
    export const inject = {
      'remote.files': filesRemote,
      'remote.workspaces': workspaceRemote,
      'remote.example/greeting': greetingRemote,
      sharedFixture: null,
      miniSlots: null,
    };
    export async function apply(ctx: Context) {
      const [workspace] = await ctx['remote.workspaces'].list({});
      if (!workspace) throw new Error('Missing fixture workspace');
      await ctx['remote.files'].tree({ id: workspace.id });
      if (false) {
        // @ts-expect-error The contract requires a string workspace id.
        void ctx['remote.files'].tree({ id: 42 });
      }
      const { greeting } = await ctx['remote.example/greeting'].hello({ name: 'packed contract' });
      if (greeting !== 'Hello, packed contract')
        throw new Error('Independent remote contract failed');
      if (ctx.sharedFixture !== shared) throw new Error('Duplicate shared browser module');
      const slots: SlotPort = ctx.miniSlots;
      slots.inject('sidebar.footer', () => slots.register(
        { name: 'sidebar.footer', id: 'shared-fixture' },
        function SharedFixture() {
          const [value, setValue] = useState(shared.value);
          return <button className="shared-fixture" onClick={() => setValue(++shared.value)}>Shared fixture {value}</button>;
        },
      ));
    }
  `,
  );
  await execFile(process.execPath, [tsc, ...strict, '--noEmit', '--jsx', 'react-jsx', 'web.tsx'], {
    cwd: consumerDirectory,
  });
  await bundleClient(consumerDirectory, { browser: './web.tsx' });
  const consumerPack = parseNpmPackResult(
    (await npm(['pack', '--json', '--pack-destination', work], { cwd: consumerDirectory })).stdout,
  );
  const plugins = [notesPack, greetingPack, modelPack, workbenchPack, providerPack, consumerPack];
  const fixturePatches = parse(
    await readFile(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
  );
  await cli(
    'web',
    'plugin',
    'add',
    ...plugins.map(({ filename }) => join(work, filename)),
    '--no-audit',
    '--no-fund',
  );
  const profileDirectory = join(paths.home, 'profiles', 'web');
  const profileManifest = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
  for (const plugin of plugins) assert.ok(profileManifest.dependencies[plugin.name]);
  assert.equal(await realpath(join(profileDirectory, 'node_modules', name)), await realpath(published));
  assert.equal(await realpath(join(paths.home, 'node_modules', name)), await realpath(published));
  await access(join(profileDirectory, 'node_modules', notesPack.name, 'dist/plugin.js'));
  const profileFile = join(profileDirectory, 'cordis.patch.yml');
  await writeFile(
    profileFile,
    stringify([
      ...fixturePatches,
      { id: 'core:web-server', config: { port: 3837, libraries: [sharedSpecifier] } },
      {
        insert: [
          { id: 'task-notes', name: notesPack.name + '/host' },
          { id: 'greeting-service', name: greetingPack.name },
          { id: 'greeting-route', name: greetingPack.name + '/route' },
          { id: 'example-provider', name: modelPack.name },
          { id: 'browser-panel', name: workbenchPack.name + '/host', config: { replaceComposer: true } },
          {
            id: 'workbench',
            name: workbenchPack.name + '/frontend/workbench',
            runtime: 'browser',
            disabled: true,
          },
          { id: 'alternate-files', name: providerName + '/files', disabled: true },
          { id: 'shared-provider', name: providerName + '/frontend/browser', runtime: 'browser' },
          { id: 'shared-consumer', name: consumerName + '/frontend/browser', runtime: 'browser' },
        ],
      },
    ]),
  );
  await checkWeb(installation, async ({ origin, token, request: get }) => {
    const write = (path: string, method: string, body: unknown) =>
      get(path, { method, body: JSON.stringify(body) });
    const configure = async (patch: unknown) => {
      const response = await write('/api/settings', 'PATCH', { patches: patch });
      assert.equal(response.status, 200, await response.text());
    };
    assert.deepEqual(await (await get('/api/greeting/hello/mini-harness')).json(), {
      greeting: 'Hello, mini-harness',
    });
    await configure([{ id: 'greeting-service', disabled: true }]);
    assert.equal((await get('/api/greeting/hello/mini-harness')).status, 404);
    await configure([{ id: 'greeting-service', disabled: false }]);
    assert.equal((await get('/api/greeting/hello/mini-harness')).status, 200);
    const current = await (await get('/api/settings/plugins/task-notes?target=profile')).json();
    const label = await write('/api/settings/plugins/task-notes', 'PUT', {
      target: 'profile',
      version: current.version,
      config: { label: 'Progress update' },
    });
    assert.equal(label.status, 200);
    const secret = 'installed-fixture-token';
    const credential = await write('/api/extensions/task-notes/credential', 'PUT', { token: secret });
    assert.equal(credential.status, 200);
    assert.deepEqual(await credential.json(), { credential: true });
    assert.deepEqual(await (await get('/api/extensions/task-notes/smoke')).json(), {
      label: 'Progress update',
      ready: true,
      credential: true,
    });
    const bootstrap: import('@mini-harness/transport/client-bootstrap').BrowserBootstrap = await (
      await get('/api/bootstrap')
    ).json();
    assert.doesNotMatch(JSON.stringify(bootstrap), new RegExp(secret));
    assert.equal(bootstrap.errors, undefined);
    const notes = bootstrap.ui.find(({ id }) => id === 'task-notes');
    assert.ok(notes);
    assert.equal(bootstrap.settings['task-notes']?.config.label, 'Progress update');
    const panel = bootstrap.ui.find(({ id }) => id === 'browser-panel');
    assert.ok(panel?.browser);
    const panelStylesheet = panel.styles?.[0];
    assert.ok(panelStylesheet);
    assert.equal((await get(panelStylesheet)).status, 200);
    const bundledPanel = await (await get(panel.browser)).text();
    const chunks = moduleReferences(ts.createSourceFile('panel.js', bundledPanel, ts.ScriptTarget.Latest))
      .map((literal) => literal.text)
      .filter((specifier) => specifier.startsWith('./') && specifier.endsWith('.js'));
    assert.ok(chunks.length);
    for (const chunk of chunks) {
      assert.equal((await get(new URL(chunk, origin + panel.browser).pathname)).status, 200, chunk);
    }

    const runIn = async (
      sessionId: string,
      body: { message: string; model?: { provider: string; id: string } },
    ) => {
      const path = '/api/sessions/' + sessionId;
      const {
        leafId,
        epoch,
        sequence,
        run: previous,
      }: SessionSnapshot = await (await get(path + '/history')).json();
      const accepted = await write(path + '/runs', 'POST', { ...body, target: { leafId } });
      assert.equal(accepted.status, 202, await accepted.text());
      const stream = await get(path + '/events?epoch=' + epoch + '&after=' + sequence, {
        signal: AbortSignal.timeout(30000),
      });
      assert.equal(stream.status, 200);
      const events = await readEventsUntil(
        stream,
        (event) => event.type === 'run' && event.run.id !== previous?.id && !isRunning(event.run),
      );
      const result = events.at(-1);
      assert.ok(result?.type === 'run');
      assert.equal(result.run.state, 'completed', result.run.error);
      return JSON.stringify(events);
    };
    const { id: sessionId } = await (await write('/api/sessions', 'POST', {})).json();
    const mockModel = { provider: 'local-mock', id: 'mock-model' };
    assert.match(await runIn(sessionId, { message: 'Pack smoke test', model: mockModel }), /Mock response/);
    const conversation: {
      timeline: import('@mini-harness/conversation/stream').RunHistoryEntry[];
    } = await (await get('/api/sessions/' + sessionId + '/history')).json();
    assert.deepEqual(
      conversation.timeline.flatMap((entry) =>
        entry.type === 'record' && entry.plugin === 'task-notes'
          ? [{ title: entry.title, content: entry.content }]
          : [],
      ),
      [{ title: 'Progress update', content: 'Installed plugin recorded progress' }],
    );

    const { id: scopedId } = await (await write('/api/sessions', 'POST', {})).json();
    const echo = { provider: 'example', id: 'echo' };
    const response = await runIn(scopedId, { message: 'Installed provider', model: echo });
    assert.match(response, /Echo: Installed provider/);
    const scope = 'session:' + scopedId;
    await configure([
      scopeComposition({
        [scope]: {
          isolate: { harnessRunExecution: true },
          config: [{ id: 'scoped-run-strategy', name: modelPack.name + '/run' }],
        },
      }),
    ]);
    const scopedRun = await runIn(scopedId, { message: 'Installed run strategy' });
    assert.match(scopedRun, /Scoped echo: Installed run strategy/);
    assert.match(scopedRun, /Echo complete/);
    await configure([scopeComposition({ [scope]: null })]);
    await runIn(scopedId, {
      message: 'Select the mock model for the browser',
      model: mockModel,
    });
    const { chromium, expect } = await import('@playwright/test');
    const browser = await chromium.launch(
      process.env.MINI_HARNESS_CHROMIUM ? { executablePath: process.env.MINI_HARNESS_CHROMIUM } : {},
    );
    try {
      const page = await browser.newPage();
      page.on('pageerror', (error) => console.error(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') console.error(message.text());
      });
      await page.goto(origin + '/#token=' + token);
      const sharedButton = page.getByRole('button', { name: 'Shared fixture 0' });
      await expect(sharedButton).toBeVisible({ timeout: 15000 });
      await expect(sharedButton).toHaveCSS('color', 'rgb(1, 2, 3)');
      await sharedButton.click();
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible();
      const sharedStyles = await page
        .locator('link[data-shell-style]')
        .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
      await configure([{ id: 'shared-provider', disabled: true }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
      await configure([{ id: 'shared-provider', disabled: false }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible({ timeout: 15000 });
      assert.deepEqual(
        await page
          .locator('link[data-shell-style]')
          .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href)),
        sharedStyles,
      );
      await configure([{ id: 'greeting-route', disabled: true }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
      await configure([{ id: 'greeting-route', disabled: false }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible({ timeout: 15000 });
      await configure([{ id: 'shared-consumer', disabled: true }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
      await configure([{ id: 'shared-consumer', disabled: false }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible({ timeout: 15000 });
      const replacement = page.getByRole('textbox', { name: 'Replacement message' });
      await expect(replacement).toBeVisible({ timeout: 15000 });
      const panelStyle = page.locator('link[href="' + panelStylesheet + '"]');
      await expect(panelStyle).toHaveCount(1);
      await replacement.fill(mathPrompt);
      await page.getByRole('button', { name: 'Send replacement message' }).click();
      await expect(page.locator('math mfrac')).toHaveText('12');
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.fonts].some((font) => font.family === 'KaTeX_Main' && font.status === 'loaded'),
          ),
        )
        .toBe(true);
      await replacement.fill('Keep this draft on unmount');
      await page.getByLabel('Replacement attachments').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Kept attachment'),
      });
      const attachment = page.getByRole('button', { name: 'Remove notes.txt' });
      await expect(attachment).toBeVisible();
      const panelButton = page.getByRole('button', { name: 'Example panel', exact: true });
      await panelButton.click();
      await expect(page.getByText('Example panel is ready.')).toBeVisible();
      await page.getByRole('button', { name: 'Preview', exact: true }).click();
      const preview = page.getByRole('dialog', { name: 'Example preview' });
      await expect(preview).toBeVisible();
      await configure([{ id: 'browser-panel', disabled: true }]);
      await expect(preview).toHaveCount(0);
      await expect(panelButton).toHaveCount(0);
      await expect(replacement).toHaveCount(0);
      const nativeComposer = page.getByRole('textbox', { name: 'Message', exact: true });
      await expect(nativeComposer).toHaveText('Keep this draft on unmount');
      await expect(attachment).toBeVisible();
      await attachment.click();
      await nativeComposer.fill('');
      await expect(panelStyle).toHaveCount(0);
      assert.equal((await get(panel.browser)).status, 404);
      await configure([{ id: 'browser-panel', disabled: false }]);
      await expect(replacement).toBeVisible({ timeout: 15000 });
      await expect(panelStyle).toHaveCount(1);
      assert.equal((await get(panel.browser)).status, 200);
      await configure([{ id: 'files-web', disabled: true }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
      await configure([{ id: 'alternate-files', disabled: false }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible();
      await configure([{ id: 'alternate-files', disabled: true }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
      await configure([{ id: 'files-web', disabled: false }]);
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible();
      // Acquire the replacement root before unloading the current layout: module activation is async.
      await configure([{ id: 'workbench', disabled: false }]);
      await expect(page.getByRole('heading', { name: 'Example workbench' })).toBeVisible();
      await configure([
        { id: 'browser-panel', disabled: true },
        { id: 'conversation', disabled: true },
        { id: 'layout', disabled: true },
      ]);
      await expect(page.getByRole('heading', { name: 'Example workbench' })).toBeVisible();
      await expect(panelStyle).toHaveCount(0);
      const active: typeof bootstrap = await (await get('/api/bootstrap')).json();
      assert.ok(!active.ui.some(({ id }) => id === 'browser-panel'));
      const workbench = page.getByRole('textbox', { name: 'Workbench input' });
      await workbench.fill('Installed independent frontend');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText('Installed independent frontend', { exact: true })).toBeVisible();
    } finally {
      await browser.close();
    }
    // The two views share a Vite build. Its assets disappear with the last active entry.
    await configure([
      { id: 'layout', disabled: false },
      { id: 'conversation', disabled: false },
      { id: 'workbench', disabled: true },
    ]);
    assert.equal((await get(panel.browser)).status, 404);
  });
  await cli('web', 'plugin', 'remove', ...plugins.map(({ name }) => name), '--no-audit', '--no-fund');
  const afterRemoval = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
  for (const { name } of plugins) {
    assert.ok(!afterRemoval.dependencies?.[name]);
    await assert.rejects(access(join(profileDirectory, 'node_modules', name)));
  }
  console.log('The four installed examples passed local plugin checks');
}

await checkPackage(checkExamples, ({ messages }) => {
  const prompt = messages.at(-1)?.content;
  if (prompt === 'Pack smoke test')
    return { tool: 'save_task_note', args: { note: 'Installed plugin recorded progress' } };
  if (prompt === mathPrompt) return String.raw`The fraction is $\frac{1}{2}$.`;
  return 'Mock response';
});
