import { scopeComposition } from '../test/support/profile.ts';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { execFile as exec } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import type { ProfileConfiguration } from '@mini-harness/plugin-api/configuration';
import { parseNpmPackResult } from './npm-pack.ts';
import { workspaceExport, workspacePackages } from './workspace.ts';
import { toolRecords } from '../test/support/runs.ts';
import { createFixturePaths, createMockProvider } from '../test/support/mock-provider.ts';

const execFile = promisify(exec);
const mathPrompt = 'Render the installed fraction';
const terminalPrompt = 'Open an installed terminal';
const terminalReadPrompt = 'Read installed terminal ';
const terminalClosePrompt = 'Close installed terminal ';
const npmPath =
  process.env.MINI_HARNESS_NPM_CLI ??
  resolve(
    dirname(process.execPath),
    process.platform === 'win32'
      ? 'node_modules/npm/bin/npm-cli.js'
      : '../lib/node_modules/npm/bin/npm-cli.js',
  );
await access(npmPath);
const npm = (args: string[], options = {}) =>
  execFile(process.execPath, [npmPath, ...args], { timeout: 120000, ...options });

async function availablePort() {
  const listener = createServer();
  await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
  const address = listener.address();
  await new Promise<void>((done) => listener.close(() => done()));
  if (!address || typeof address === 'string') throw new Error('Missing local port');
  return address.port;
}

async function checkPackage() {
  const work = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'mini-harness-pack-'));
  const mock = await createMockProvider(({ messages }) => {
    const prompt = messages.at(-1)?.content;
    if (prompt === 'Pack smoke test')
      return { tool: 'save_task_note', args: { note: 'Installed SDK recorded progress' } };
    if (prompt === terminalPrompt) return { tool: 'terminal_open', args: {} };
    if (prompt?.startsWith(terminalReadPrompt))
      return {
        tool: 'terminal_read',
        args: { id: prompt.slice(terminalReadPrompt.length), revision: 0, timeoutMs: 5000 },
      };
    if (prompt?.startsWith(terminalClosePrompt))
      return { tool: 'terminal_close', args: { id: prompt.slice(terminalClosePrompt.length) } };
    if (prompt === mathPrompt) return String.raw`The fraction is $\frac{1}{2}$.`;
    return 'Mock response';
  });
  const { root, paths } = createFixturePaths(mock.url);
  const installed = join(work, 'install');
  const plugin = join(installed, 'task-notes');
  let started = false;
  const cliWithHome = (home: string, ...args: string[]) =>
    npm(['exec', '--offline', '--', 'mini-harness', ...args], {
      cwd: installed,
      env: { ...process.env, MINI_HARNESS_HOME: home },
    });
  const cli = (...args: string[]) => cliWithHome(paths.home, ...args);
  try {
    const packed = await npm(['pack', '--json', '--pack-destination', work], { cwd: resolve('dist') });
    const { name, filename, files } = parseNpmPackResult(packed.stdout);
    for (const path of [
      'README.md',
      'SECURITY.md',
      'LICENSE',
      'THIRD_PARTY_NOTICES.md',
      'docs/plugins.md',
      'docs/examples/task-notes/package.json',
      'profiles/base.yml',
      'profiles/web.yml',
      'profiles/headless.yml',
      'profiles/defaults/web.yml',
      'profiles/defaults/headless.yml',
      'vendor/cordis/LICENSE',
      'vendor/cordis-loader/LICENSE',
      'vendor/cosmokit/LICENSE',
      'vendor/cordis/src/index.js',
      'vendor/cordis-loader/src/index.js',
      'vendor/cordis-include/src/index.js',
      'vendor/cordis-runtime/src/index.js',
      'vendor/cosmokit/src/index.js',
      'packages/web/ui-runtime/src/browser/vendor/react/react.js',
      'packages/web/ui-runtime/src/browser/vendor/react/react-dom.js',
      'packages/web/ui-runtime/src/browser/vendor/react/react-dom-client.js',
      'packages/web/ui-runtime/src/browser/vendor/react/jsx-runtime.js',
      'packages/web/ui-runtime/src/browser/vendor/react/react.LICENSE',
      'packages/web/ui-runtime/src/browser/vendor/react/react-dom.LICENSE',
      'packages/web/ui-runtime/src/browser/vendor/react/scheduler.LICENSE',
    ])
      assert.ok(
        files.some((file) => file.path === path),
        'Missing vendored framework file: ' + path,
      );
    const { target: markdown } = workspaceExport(workspacePackages(), '@mini-harness/ui-markdown');
    const markdownVendor = markdown.slice(0, markdown.lastIndexOf('/') + 1) + 'vendor/';
    for (const asset of [
      'katex.js',
      'katex.min.css',
      'fonts/KaTeX_Main-Regular.woff2',
      'katex.LICENSE',
      'KaTeX-fonts.OFL',
    ])
      assert.ok(
        files.some((file) => file.path === markdownVendor + asset),
        'Missing KaTeX asset: ' + asset,
      );
    assert.ok(
      files.every(({ path }) => !/\/fonts\/KaTeX_.*\.(?:woff|ttf)$/.test(path)),
      'Only WOFF2 KaTeX fonts should be shipped',
    );
    assert.equal(
      files.filter(({ path }) => path.endsWith('/fonts/KaTeX_Main-Regular.woff2')).length,
      1,
      'KaTeX fonts should be shipped once',
    );
    assert.ok(
      files.every(
        ({ path }: { path: string }) =>
          !/^((?:dist|scripts|test)\/|docs\/.*\.js$)/.test(path) &&
          !/^(?:packages|vendor)\/.+\/package\.json$/.test(path) &&
          !/\/tests\//.test(path) &&
          !/\.(?:test|spec)\.js$/.test(path),
      ),
      'Published package must exclude private manifests and test artifacts',
    );
    await mkdir(installed);
    const tarball = 'file:../' + filename;
    const { version: nodeTypes } = JSON.parse(
      await readFile(resolve('node_modules/@types/node/package.json'), 'utf8'),
    );
    // Use the Bedrock middleware version already selected by the workspace lockfile.
    const pi = createRequire(import.meta.resolve('@earendil-works/pi-ai'));
    const bedrock = createRequire(pi.resolve('@aws-sdk/client-bedrock-runtime'));
    const { version: websocketMiddleware } = bedrock('@aws-sdk/middleware-websocket/package.json');
    const fixture = {
      name: 'mini-harness-install-check',
      private: true,
      type: 'module',
      version: '0.0.0',
      dependencies: { [name]: tarball },
      devDependencies: {
        '@types/node': nodeTypes,
        '@types/react': '19.2.2',
        '@types/react-dom': '19.2.2',
      },
      overrides: { '@aws-sdk/middleware-websocket': websocketMiddleware },
    };
    await writeFile(join(installed, 'package.json'), JSON.stringify(fixture));
    console.log('Installing ' + filename + ' in a standalone npm project');
    await npm(
      ['install', '--prefer-offline', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
      {
        cwd: installed,
        timeout: 240000,
      },
    );
    const published = join(installed, 'node_modules', name);
    const manifest = JSON.parse(await readFile(join(published, 'package.json'), 'utf8'));
    assert.ok(
      manifest.dependencies['@lydell/node-pty'],
      'The installed package must require its PTY backend',
    );
    for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies'])
      assert.doesNotMatch(JSON.stringify(manifest[section] ?? {}), /@mini-harness\/|workspace:\*/);
    const publicExports: Record<string, string | { types: string; default: string }> = manifest.exports;
    assert.equal(publicExports['./profiles/*'], './profiles/*');
    assert.equal(manifest.bin['mini-harness'], './bin/mini-harness.js');
    assert.equal(manifest.private, undefined);
    for (const directory of ['devDependencies', 'scripts', 'packageManager']) {
      assert.equal(manifest[directory], undefined, 'Published manifest includes ' + directory);
    }
    for (const [specifier, target] of Object.entries(publicExports)) {
      if (specifier === './profiles/*') continue;
      for (const path of typeof target === 'string' ? [target] : [target.types, target.default]) {
        assert.ok(
          files.some((file) => file.path === path.slice(2)),
          'Missing public export: ' + path,
        );
      }
    }
    for (const { path } of files.filter(({ path }) => /\.(?:js|d\.ts)$/.test(path))) {
      const emitted = await readFile(join(published, path), 'utf8');
      const source = ts.createSourceFile(path, emitted, ts.ScriptTarget.Latest, true);
      for (const { literal } of moduleReferences(source))
        assert.ok(
          !literal.text.startsWith('@mini-harness/'),
          path + ' depends on a private workspace: ' + literal.text,
        );
    }
    await writeFile(
      join(installed, 'sdk-types.mts'),
      `
      import type { Context, Plugin } from 'mini-harness/cordis';
      import { createScopeKey } from 'mini-harness/scopes';
      import type { ProfileScopes } from 'mini-harness/configuration';
      import type { Sessions } from 'mini-harness/sessions';
      import type { UpgradeHandler } from 'mini-harness/transport';
      import type { ProcessPort } from 'mini-harness/process';
      import type { ConversationExecutionPort } from 'mini-harness/conversation-execution';
      import type { InputContext } from 'mini-harness/conversation-execution/events';
      import type { ModelSelectionPolicy } from 'mini-harness/models';
      import type { SlotRenderer } from 'mini-harness/ui-slots';
      import type { ComposerModel } from 'mini-harness/conversation/composer';
      import type { RightTabsPort } from 'mini-harness/ui-layout';

      declare module 'mini-harness/cordis' {
        interface Context { example: { greet(name: string): string } }
      }
      declare module 'mini-harness/ui-slots' {
        interface SlotMap { 'example.panel': { kind: 'single' } }
      }
      declare const ctx: Context;
      declare const render: SlotRenderer;

      const plugin: Plugin = {
        apply(ctx) { ctx.provide('example', { greet: (name: string) => name.toUpperCase() }); }
      };
      ctx.example.greet('world');
      // @ts-expect-error The declared service takes a string.
      ctx.example.greet(1);
      // @ts-expect-error TypeScript plugins declare their own services.
      ctx.undeclared;

      const key = createScopeKey();
      const scopes: ProfileScopes = ctx.harnessProfileScopes;
      ctx.effect(() => scopes.register(ctx, 'example', id => id === 'resource' ? { key } : undefined));
      void scopes.changed('example:resource');
      const processes: ProcessPort = ctx.harnessProcess;
      processes.startTerminal?.({ file: 'sh', cwd: '.' });
      const execution: ConversationExecutionPort = ctx.harnessConversationExecution;
      const messageId: string = execution.send('session', { message: 'Hello' });
      execution.stop('session', 'run');
      // @ts-expect-error Stopping a conversation requires the run ID.
      execution.stop('session');
      const sessions: Sessions = ctx.harnessSessions;
      const log = sessions.log('session');
      // @ts-expect-error The registry owns the writer lifecycle.
      log.close();
      // @ts-expect-error The public log has no filesystem path.
      log.file;

      ctx.on('runs/prepare-input', (content, context: InputContext) => context.source === 'agent' ? content : undefined);
      ctx.on('runs/prepare-request', (request, step) => {
        step.signal.throwIfAborted();
        return { ...request, systemPrompt: request.systemPrompt.trim(), inputMeasurement: undefined };
      });
      ctx.on('runs/ended', (run) => { void run.id; });
      const select: ModelSelectionPolicy = (scope, requested) => {
        if (!requested.model) throw new Error('Choose a model');
        const binding = scope.harnessModels.resolve(requested.model);
        if (!binding) throw new Error('Model unavailable');
        return { model: binding.model };
      };
      ctx.provide('harnessModelSelection', select);
      ctx.get('harnessRunRecords')?.remove('note');
      // @ts-expect-error Input listeners return native user content.
      ctx.on('runs/prepare-input', () => ({ arbitrary: true }));
      const upgrade: UpgradeHandler = (_request, socket, _head, signal) => {
        if (signal.aborted) socket.destroy();
      };
      ctx.harnessUpgrades.register('/api/example/updates', upgrade);

      ctx.miniSlots.register('example.panel', render, { key: 'example' });
      // @ts-expect-error The contribution must be an element or a renderer.
      ctx.miniSlots.register('sidebar.primary', 'example', { key: 'example' });
      const tabs: RightTabsPort = ctx.miniTabs;
      ctx.on('layout/tab-scope-changed', () => tabs.inspect('Preview', document.createElement('div'), ctx.fiber.signal));
      const composer: ComposerModel = ctx.miniComposer;
      // @ts-expect-error The draft snapshot cannot be edited directly.
      composer.draft().text = 'Replace this';
    `,
    );
    const tsc = resolve('node_modules/typescript/bin/tsc');
    const persistence = 'memory-session-persistence';
    const provider = await readFile(resolve('test/support/session-persistence.ts'), 'utf8');
    await writeFile(
      join(installed, persistence + '.ts'),
      provider.replace('@mini-harness/sessions/persistence', 'mini-harness/sessions/persistence'),
    );
    await execFile(
      process.execPath,
      [
        tsc,
        '--strict',
        '--noEmitOnError',
        '--target',
        'ES2022',
        '--module',
        'NodeNext',
        'sdk-types.mts',
        persistence + '.ts',
      ],
      { cwd: installed },
    );
    assert.match((await cli('--help')).stdout, /minimal native agent harness/);
    assert.equal((await cli('--version')).stdout.trim(), manifest.version);
    await cp(resolve('docs/examples/task-notes'), plugin, { recursive: true });
    await execFile(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: plugin });
    const examples = join(installed, 'sdk-examples');
    await mkdir(examples);
    const runtimeExamples = ['browser-panel', 'run-strategy', 'model-provider', 'workbench'];
    for (const example of [
      ...runtimeExamples,
      'greeting-service',
      'greeting-route',
      'scoped-tool',
      'conversation-policy',
      'process-preview',
    ])
      await cp(resolve('docs/examples', example), join(examples, example), { recursive: true });
    await writeFile(
      join(examples, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          jsx: 'react-jsx',
          strict: true,
          noEmitOnError: true,
          rewriteRelativeImportExtensions: true,
        },
        include: ['**/*.ts', '**/*.tsx'],
      }),
    );
    await execFile(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: examples });
    const additional = [];
    for (const id of runtimeExamples) {
      const directory = join(examples, id);
      await writeFile(
        join(directory, 'package.json'),
        JSON.stringify({
          name: 'mini-harness-sdk-' + id,
          version: '1.0.0',
          type: 'module',
          exports:
            id === 'model-provider'
              ? { '.': './plugin.js', './transport': './transport.js' }
              : id === 'browser-panel'
                ? { '.': './plugin.js', './browser': './web.js' }
                : id === 'workbench'
                  ? { './browser': './web.js' }
                  : './plugin.js',
          peerDependencies: { 'mini-harness': '^0.4.0' },
        }),
      );
      const packed = parseNpmPackResult(
        (await npm(['pack', '--json', '--pack-destination', work], { cwd: directory })).stdout,
      );
      additional.push({ ...packed, id });
    }
    const webDump: ProfileConfiguration = parse(
      (await cli('web', '--from-default-profile', 'web', '--dump-config')).stdout,
    );
    assert.ok(webDump.plugins.some(({ module }) => module === 'mini-harness/plugins/web-server'));
    const headlessDump: ProfileConfiguration = parse(
      (await cli('headless', '--from-default-profile', 'headless', '--dump-config')).stdout,
    );
    assert.ok(headlessDump.plugins.some(({ module }) => module === 'mini-harness/plugins/headless'));
    assert.ok(
      headlessDump.plugins.some(({ module }) => module === 'mini-harness/plugins/conversation-execution'),
    );
    assert.ok(headlessDump.plugins.every(({ browser, id }) => !browser && id !== 'core:web-server'));
    const headlessHome = join(work, 'headless-home');
    await mkdir(headlessHome, { mode: 0o700 });
    await cp(join(paths.home, 'models.json'), join(headlessHome, 'models.json'));
    const headless = await cliWithHome(
      headlessHome,
      'headless',
      '--cwd',
      paths.cwd,
      '--model',
      'local-mock/mock-model',
      '--prompt',
      'Installed headless smoke test',
    );
    assert.match(headless.stdout, /Mock response/);
    const pluginPack = parseNpmPackResult(
      (await npm(['pack', '--json', '--pack-destination', work], { cwd: plugin })).stdout,
    );
    await cli(
      'plugin',
      '--profile',
      'web',
      'add',
      join(work, pluginPack.filename),
      ...additional.map(({ filename }) => join(work, filename)),
      '--legacy-peer-deps',
      '--no-audit',
      '--no-fund',
    );
    const profileDirectory = join(paths.home, 'profiles', 'web');
    await cp(join(installed, persistence + '.js'), join(profileDirectory, persistence + '.js'));
    const profileManifest = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
    assert.ok(profileManifest.dependencies[pluginPack.name]);
    await access(join(profileDirectory, 'node_modules', pluginPack.name, 'plugin.js'));
    const profileFile = join(profileDirectory, 'cordis.yml');
    const template: { include: string[] } = parse(await readFile(profileFile, 'utf8'));
    await writeFile(
      profileFile,
      stringify({
        include: template.include,
        plugins: [
          { id: 'conversation-title', disabled: true },
          { id: 'session-fs', disabled: true },
          { id: persistence, module: './' + persistence + '.js' },
          { id: 'task-notes', module: pluginPack.name, browser: pluginPack.name + '/browser' },
          ...additional.map(({ id, name }) => {
            if (id === 'browser-panel')
              return { id, module: name, browser: name + '/browser', config: { replaceComposer: true } };
            if (id === 'workbench') return { id, browser: name + '/browser', disabled: true };
            return { id, module: name, disabled: true };
          }),
        ],
      }),
    );
    const port = await availablePort();
    const launch = await cli('--detached', '--cwd', paths.cwd, '--port', String(port));
    assert.match(launch.stdout, /started independently/);
    started = true;
    const origin = 'http://127.0.0.1:' + port;
    const token = /#token=([a-f0-9]{64})/.exec(launch.stdout)?.[1];
    assert.ok(token);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const get = (path: string) => fetch(origin + path, { headers });
    const write = (path: string, method: string, body: unknown) =>
      fetch(origin + path, { method, headers, body: JSON.stringify(body) });
    const catalog: { id: string; title: string; description: string; external: boolean }[] = await (
      await get('/api/plugins')
    ).json();
    assert.equal(catalog.find(({ id }) => id === 'task-notes')?.title, 'Task notes');
    const builtins = catalog.filter(({ external }) => !external);
    assert.equal(new Set(builtins.map(({ title }) => title)).size, builtins.length);
    for (const { id, description } of builtins) assert.ok(description.trim(), id);
    const patchLabel = (label: string) => write('/api/settings/plugins/task-notes', 'PATCH', { label });
    assert.equal((await patchLabel('Progress update')).status, 200);
    const secret = 'installed-fixture-token';
    const credential = await write('/api/extensions/task-notes/credential', 'PUT', { token: secret });
    assert.equal(credential.status, 200);
    assert.deepEqual(await credential.json(), { credential: true });
    assert.deepEqual(await (await get('/api/extensions/task-notes/smoke')).json(), {
      label: 'Progress update',
      ready: true,
      credential: true,
    });
    const bootstrap: import('@mini-harness/ui-runtime/bootstrap').BrowserBootstrap = await (
      await get('/api/bootstrap')
    ).json();
    assert.doesNotMatch(JSON.stringify(bootstrap), new RegExp(secret));
    assert.equal(bootstrap.errors, undefined);
    const layout = bootstrap.ui.find(({ id }) => id === 'layout');
    assert.ok(layout?.browser && layout.styles?.length);
    assert.equal((await get(layout.browser)).status, 200);
    assert.equal((await get(layout.styles[0])).status, 200);
    const notes = bootstrap.ui.find(({ id }) => id === 'task-notes');
    assert.equal(notes?.config?.label, 'Progress update');
    const panel = bootstrap.ui.find(({ id }) => id === 'browser-panel');
    assert.ok(panel?.browser);
    assert.equal((await get('/')).status, 200);
    assert.equal((await get(new URL('web/composer.js', origin + panel.browser).pathname)).status, 200);

    const runIn = async (
      sessionId: string,
      body: { message: string; model?: { provider: string; id: string } },
    ) => {
      const path = '/api/sessions/' + sessionId;
      const { leafId } = await (await get(path + '/history')).json();
      assert.equal((await write(path + '/runs', 'POST', { ...body, target: { leafId } })).status, 202);
      const { run } = await (await get(path + '/runs')).json();
      const stream = await get(path + '/events?run=' + run.id);
      assert.equal(stream.status, 200);
      return stream.text();
    };
    const { id: sessionId } = await (await write('/api/sessions', 'POST', {})).json();
    assert.match(await runIn(sessionId, { message: 'Pack smoke test' }), /Mock response/);
    const conversation: {
      timeline: import('@mini-harness/conversation-execution/stream').RunHistoryEntry[];
    } = await (await get('/api/sessions/' + sessionId + '/history')).json();
    assert.deepEqual(
      conversation.timeline.flatMap((entry) =>
        entry.type === 'record' && entry.plugin === 'task-notes'
          ? [{ title: entry.title, content: entry.content }]
          : [],
      ),
      [{ title: 'Progress update', content: 'Installed SDK recorded progress' }],
    );
    const followUp = await write('/api/extensions/task-notes/follow-up', 'POST', {
      parentId: sessionId,
      message: 'Follow up',
    });
    assert.equal(followUp.status, 200);
    const child = await followUp.json();
    assert.equal(child.text, 'Mock response');
    assert.equal((await (await get('/api/sessions/' + child.childId)).json()).ownerId, sessionId);

    const { id: scopedId } = await (await write('/api/sessions', 'POST', {})).json();
    const scope = 'session:' + scopedId;
    const configure = async (patch: unknown) => {
      const response = await write('/api/settings', 'PATCH', patch);
      assert.equal(response.status, 200, await response.text());
    };
    assert.equal(
      (await write('/api/sessions/' + scopedId + '/approval-mode', 'PATCH', { mode: 'automatic' })).status,
      200,
    );
    const runTerminal = async (message: string) => {
      await runIn(scopedId, { message });
      const history = (await (await get('/api/sessions/' + scopedId + '/history')).json()).timeline;
      const result = toolRecords(history).at(-1)?.content;
      assert.equal(result?.state, 'finished', JSON.stringify(result));
      const output = result?.content?.[0];
      if (output?.type !== 'text') throw new Error('Missing installed terminal tool result');
      return JSON.parse(output.text);
    };
    const terminal = await runTerminal(terminalPrompt);
    assert.equal(terminal.status, 'running');
    const prompt = await runTerminal(terminalReadPrompt + terminal.id);
    assert.equal(prompt.status, 'output', JSON.stringify(prompt));
    assert.ok(prompt.revision > 0);
    assert.equal((await runTerminal(terminalClosePrompt + terminal.id)).status, 'closed');
    await configure({ plugins: [{ id: 'terminal', disabled: true }] });
    await configure({
      plugins: [
        scopeComposition({
          [scope]: {
            isolate: ['harnessRunExecution'],
            entries: [{ id: 'run-strategy', module: 'mini-harness-sdk-run-strategy' }],
          },
        }),
      ],
    });
    const scopedRun = await runIn(scopedId, { message: 'Installed run strategy' });
    assert.match(scopedRun, /Scoped echo: Installed run strategy/);
    assert.match(scopedRun, /Echo complete/);
    await configure({
      plugins: [
        { id: 'model-provider', disabled: false },
        scopeComposition({
          [scope]: {
            isolate: [],
            entries: [
              { id: 'run-strategy', remove: true },
              { id: 'model-transport', module: 'mini-harness-sdk-model-provider/transport' },
            ],
          },
        }),
      ],
    });
    assert.match(
      await runIn(scopedId, { message: 'Override adapter', model: { provider: 'example', id: 'echo' } }),
      /Scoped model transport/,
    );
    if (process.argv.includes('--browser')) {
      await configure({
        plugins: [scopeComposition({ [scope]: null }), { id: 'model-provider', disabled: true }],
      });
      await runIn(scopedId, {
        message: 'Select the mock model for the browser',
        model: { provider: 'local-mock', id: 'mock-model' },
      });
      const { chromium, expect } = await import('@playwright/test');
      const browser = await chromium.launch({ executablePath: process.env.MINI_HARNESS_CHROMIUM });
      try {
        const page = await browser.newPage();
        await page.goto(origin + '/#token=' + token);
        assert.equal(
          await page.evaluate(async () => {
            const { useState } = await import('react');
            const { createRoot } = await import('react-dom/client');
            const { flushSync } = await import('react-dom');
            const { jsx } = await import('react/jsx-runtime');
            const node = document.createElement('div');
            const root = createRoot(node);
            function Probe() {
              const [value] = useState('shared React runtime');
              return jsx('span', { children: value });
            }
            try {
              flushSync(() => root.render(jsx(Probe, {})));
              return node.textContent;
            } finally {
              root.unmount();
            }
          }),
          'shared React runtime',
        );
        const replacement = page.getByRole('textbox', { name: 'Replacement message' });
        await expect(replacement).toBeVisible();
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
        await replacement.fill('Preserve this draft');
        await configure({
          plugins: [
            { id: 'browser-panel', disabled: true },
            { id: 'conversation', disabled: true },
            { id: 'layout', disabled: true },
            { id: 'workbench', disabled: false },
          ],
        });
        await expect(page.getByRole('heading', { name: 'Example workbench' })).toBeVisible();
        const workbench = page.getByRole('textbox', { name: 'Workbench input' });
        await expect(workbench).toHaveValue('Preserve this draft');
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(page.getByText('Preserve this draft', { exact: true })).toBeVisible();
      } finally {
        await browser.close();
      }
      assert.equal((await get(panel.browser)).status, 404);
    }
    await assert.rejects(access(paths.registry), { code: 'ENOENT' });
    assert.match((await cli('status')).stdout, /is running/);
    assert.match((await cli('stop')).stdout, /stopped/);
    started = false;
    await cli(
      'plugin',
      '--profile',
      'web',
      'remove',
      pluginPack.name,
      ...additional.map(({ name }) => name),
      '--legacy-peer-deps',
      '--no-audit',
      '--no-fund',
    );
    const afterRemoval = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
    assert.ok(!afterRemoval.dependencies?.[pluginPack.name]);
    for (const { name } of [pluginPack, ...additional]) {
      assert.ok(!afterRemoval.dependencies?.[name]);
      await assert.rejects(access(join(profileDirectory, 'node_modules', name)));
    }
    console.log(filename + ' passed clean installation, CLI, browser assets and native agent smoke checks');
  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    if (started) await cli('stop').catch(() => {});
    await mock.close();
    await Promise.all([
      rm(work, { recursive: true, force: true }),
      rm(root, { recursive: true, force: true, maxRetries: 8 }),
    ]);
  }
}

await checkPackage();
