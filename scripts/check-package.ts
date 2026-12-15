import { scopeComposition } from '../test/support/profile.ts';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { moduleReferences } from '@mini-harness/build/assembly';
import { execFile as exec } from 'node:child_process';
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { parseNpmPackResult, type PackedArtifact } from './npm-pack.ts';
import { readEventsUntil } from '../test/support/runs.ts';
import { isRunning, type SessionSnapshot } from '@mini-harness/conversation/stream';
import {
  createFixturePaths,
  createMockProvider,
  readProviderConfiguration,
} from '../test/support/mock-provider.ts';

const execFile = promisify(exec);
const mathPrompt = 'Render the installed fraction';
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
      return { tool: 'save_task_note', args: { note: 'Installed plugin recorded progress' } };
    if (prompt === mathPrompt) return String.raw`The fraction is $\frac{1}{2}$.`;
    return 'Mock response';
  });
  const { root, paths } = createFixturePaths(mock.url);
  const installed = join(work, 'install');
  const plugin = join(installed, 'task-notes');
  let started = false;
  const cliWithHome = (home: string, ...args: string[]) =>
    execFile(
      process.execPath,
      [join(installed, 'node_modules/@catyugu/mini-harness/bin/mini-harness.js'), ...args],
      {
        cwd: installed,
        env: { ...process.env, MINI_HARNESS_HOME: home },
        timeout: 120000,
      },
    );
  const cli = (...args: string[]) => cliWithHome(paths.home, ...args);
  try {
    const packed = await npm(['pack', '--json', '--pack-destination', work], { cwd: resolve('dist') });
    const { name, filename, files: normalFiles } = parseNpmPackResult(packed.stdout);
    for (const path of [
      'README.md',
      'SECURITY.md',
      'LICENSE',
      'THIRD_PARTY_NOTICES.md',
      'docs/plugins.md',
      'docs/examples/task-notes/package.json',
      'profiles/base.patch.yml',
      'profiles/web.patch.yml',
      'profiles/headless.patch.yml',
      'profiles/defaults/web.yml',
      'profiles/defaults/headless.yml',
      'browser/manifest.json',
      'packages/app/web-app/public/index.html',
      'packages/app/web-app/public/manifest.webmanifest',
      'browser-licenses/react.LICENSE',
      'browser-licenses/react-dom.LICENSE',
      'browser-licenses/scheduler.LICENSE',
      'packages/system/process/src/windows-runner.js',
      'packages/system/process/THIRD_PARTY_NOTICES.md',
      'vendor/cordis/LICENSE',
      'vendor/cordis-loader/LICENSE',
      'vendor/cordis-include/LICENSE',
      'vendor/cosmokit/LICENSE',
      'vendor/cordis/src/index.js',
      'vendor/cordis-loader/src/index.js',
      'vendor/cordis-include/src/index.js',
      'vendor/cosmokit/src/index.js',
    ])
      assert.ok(
        normalFiles.some((file) => file.path === path),
        'Missing vendored framework file: ' + path,
      );
    for (const asset of ['katex.LICENSE', 'marked.LICENSE', 'KaTeX-fonts.OFL']) {
      assert.ok(
        normalFiles.some((file) => file.path === 'browser-licenses/' + asset),
        asset,
      );
    }
    assert.ok(
      normalFiles.every(({ path }) => !/\/KaTeX_.*\.(?:woff|ttf)$/.test(path)),
      'KaTeX ships the supported WOFF2 fonts',
    );
    assert.equal(
      normalFiles.filter(({ path }) => /\/KaTeX_Main-Regular-[^/]+\.woff2$/.test(path)).length,
      1,
      'KaTeX fonts should be shipped once',
    );
    assert.ok(
      normalFiles.every(
        ({ path }: { path: string }) =>
          !/^((?:dist|scripts|test)\/|docs\/.*\.js$)/.test(path) &&
          !/^(?:packages|vendor)\/.+\/(?:package\.json|[^/]+\.tsx)$/.test(path) &&
          !/\/tests\//.test(path) &&
          !/\.(?:test|spec)\.js$/.test(path),
      ),
      'Published package must exclude private manifests and test artifacts',
    );
    const publicFiles = normalFiles.filter(({ path }) =>
      /^(?:browser|packages\/app\/web-app\/public)\//.test(path),
    );
    assert.ok(publicFiles.length);
    assert.ok(publicFiles.every(({ path }) => !/\.(?:ts|tsx|map)$/.test(path)));
    const bytes = async (entries: { path: string }[]) =>
      (await Promise.all(entries.map(({ path }) => stat(join('dist', path))))).reduce(
        (sum, file) => sum + file.size,
        0,
      );
    console.log(
      'Normal package metrics:',
      JSON.stringify({
        compressed: (await stat(join(work, filename))).size,
        unpacked: await bytes(normalFiles),
        publicFiles: publicFiles.length,
        publicBytes: await bytes(publicFiles),
      }),
    );

    // Test the installed contracts independently of the repository's emitted directory layout.
    const relocated = join(work, 'relocated');
    await cp(resolve('dist'), relocated, { recursive: true });
    const roots = {
      packages: 'runtime-capabilities',
      vendor: 'runtime-framework',
      types: 'declarations',
      browser: 'web-resources',
    };
    function relocate(path: string) {
      for (const [from, to] of Object.entries(roots)) {
        const prefix = path.startsWith('./') ? './' : path.startsWith('!') ? '!' : '';
        if (path.slice(prefix.length).startsWith(from + '/'))
          return prefix + to + path.slice(prefix.length + from.length);
      }
      return path;
    }
    for (const [from, to] of Object.entries(roots)) await rename(join(relocated, from), join(relocated, to));
    const relocatedManifestPath = join(relocated, 'package.json');
    const relocatedManifest = JSON.parse(await readFile(relocatedManifestPath, 'utf8'));
    for (const [key, target] of Object.entries<string | Record<string, string>>(relocatedManifest.exports)) {
      relocatedManifest.exports[key] =
        typeof target === 'string'
          ? relocate(target)
          : Object.fromEntries(
              Object.entries(target).map(([condition, path]) => [condition, relocate(path)]),
            );
    }
    relocatedManifest.files = relocatedManifest.files.map(relocate);
    await writeFile(relocatedManifestPath, JSON.stringify(relocatedManifest));
    const relocatedPack = join(work, 'relocated-pack');
    await mkdir(relocatedPack);
    const { files } = parseNpmPackResult(
      (await npm(['pack', '--json', '--pack-destination', relocatedPack], { cwd: relocated })).stdout,
    );
    assert.deepEqual(
      files.map(({ path }) => path).sort(),
      normalFiles.map(({ path }) => relocate(path)).sort(),
    );
    await mkdir(installed);
    const tarball = 'file:../relocated-pack/' + filename;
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
      devDependencies: { '@types/node': nodeTypes, typescript: '~5.9.3', vite: '7.3.8' },
      overrides: { '@aws-sdk/middleware-websocket': websocketMiddleware },
    };
    await writeFile(join(installed, 'package.json'), JSON.stringify(fixture));
    console.log('Installing relocated ' + filename + ' in a standalone npm project');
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
    const publicExports: Record<string, string | Record<string, string>> = manifest.exports;
    assert.equal(publicExports['./profiles/*'], './profiles/*');
    assert.equal(manifest.bin['mini-harness'], './bin/mini-harness.js');
    assert.equal(manifest.private, undefined);
    for (const tool of ['vite', 'typescript']) assert.equal(manifest.dependencies[tool], undefined);
    for (const directory of ['devDependencies', 'scripts', 'packageManager']) {
      assert.equal(manifest[directory], undefined, 'Published manifest includes ' + directory);
    }
    for (const [specifier, target] of Object.entries(publicExports)) {
      if (specifier === './profiles/*') continue;
      for (const path of typeof target === 'string' ? [target] : Object.values(target)) {
        assert.ok(
          files.some((file) => file.path === path.slice(2) || file.path.startsWith(path.slice(2) + '/')),
          'Missing public export: ' + path,
        );
      }
    }
    for (const { path } of files.filter(({ path }) => /\.(?:js|d\.ts)$/.test(path))) {
      const emitted = await readFile(join(published, path), 'utf8');
      const source = ts.createSourceFile(path, emitted, ts.ScriptTarget.Latest, true);
      for (const literal of moduleReferences(source))
        assert.ok(
          !literal.text.startsWith('@mini-harness/'),
          path + ' depends on a private workspace: ' + literal.text,
        );
    }
    await writeFile(
      join(installed, 'plugin-types.mts'),
      `
      import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
      import type { FunctionComponent } from 'react';
      import type { SlotComponentPropsOf } from '@catyugu/mini-harness/ui-slots';
      import type {} from '@catyugu/mini-harness/ui-layout';

      declare module '@catyugu/mini-harness/cordis' {
        interface Context { example: { greet(name: string): string } }
      }
      declare module '@catyugu/mini-harness/ui-slots' {
        interface SlotMap { 'example.panel': { kind: 'single'; scope: 'root' } }
      }
      declare const ctx: Context;
      declare const View: FunctionComponent<SlotComponentPropsOf<'example.panel'>>;

      const plugin: Plugin = {
        apply(ctx) { ctx.provide('example', { greet: (name: string) => name.toUpperCase() }); }
      };
      ctx.example.greet('world');
      // @ts-expect-error The declared service takes a string.
      ctx.example.greet(1);
      // @ts-expect-error TypeScript plugins declare their own services.
      ctx.undeclared;

      ctx.miniSlots.inject('main', () => ctx.miniSlots.register({
        name: 'main',
        key: 'example',
        children: { 'example.panel': { kind: 'single', scope: 'root' } },
      }, function ExamplePage({ renderSlot }) {
        return renderSlot('example.panel', {});
      }));
      ctx.miniSlots.inject('example.panel', () =>
        ctx.miniSlots.register({ name: 'example.panel' }, View));
      // @ts-expect-error The contribution must be a React component.
      ctx.miniSlots.register({ name: 'sidebar.primary', id: 'example' }, 'example');
    `,
    );
    const tsc = resolve('node_modules/typescript/bin/tsc');
    await execFile(
      process.execPath,
      [tsc, '--strict', '--noEmitOnError', '--target', 'ES2022', '--module', 'NodeNext', 'plugin-types.mts'],
      { cwd: installed },
    );
    assert.match((await cli('--help')).stdout, /minimal native agent harness/);
    assert.equal((await cli('--version')).stdout.trim(), manifest.version);
    const freshHome = join(work, 'uninitialized-home');
    assert.match((await cliWithHome(freshHome, 'web', '--help')).stdout, /--port <number>/);
    assert.match((await cliWithHome(freshHome, 'headless', '--help')).stdout, /--prompt <text>/);
    assert.match((await cliWithHome(freshHome, 'web', '--dump-config')).stdout, /core:web-server/);
    await assert.rejects(stat(freshHome), { code: 'ENOENT' });
    // Exercise the ordinary Process provider in the relocated installed package,
    // including the private Job runner on Windows and its native dependency.
    await execFile(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
        import { Context } from '@catyugu/mini-harness/cordis';
        import { EntryTree } from '@catyugu/mini-harness/cordis-loader';
        import provider from '@catyugu/mini-harness/process/host';
        import { text } from 'node:stream/consumers';
        const ctx = new Context();
        const entries = new EntryTree(ctx, () => ({ plugin: provider }));
        await entries.update([{ id: 'process', name: 'process' }]);
        try {
          const child = ctx.harnessProcess.start({
            file: process.execPath,
            args: ['-e', 'process.stdin.pipe(process.stdout)'],
            cwd: process.cwd(),
          });
          child.stdin.end('installed process');
          const [stdout, stderr, status, empty, complete] = await Promise.all([
            text(child.stdout), text(child.stderr), child.finished, child.waitForExit(), child.outputComplete,
          ]);
          if (stdout !== 'installed process' || stderr || status.code !== 0 || !empty || !complete)
            throw new Error('Installed process contract failed');
        } finally {
          await entries.update([]);
        }
      `,
      ],
      { cwd: installed, timeout: 20000 },
    );
    await cp(resolve('docs/examples/task-notes'), plugin, { recursive: true });
    await npm(['run', 'build'], { cwd: plugin });
    const examples = join(installed, 'plugin-examples');
    await mkdir(examples);
    const runtimeExamples = [
      'browser-panel',
      'run-strategy',
      'workbench',
      'greeting-service',
      'greeting-route',
    ];
    for (const example of [
      ...runtimeExamples,
      'model-provider',
      'scoped-tool',
      'conversation-policy',
      'process-preview',
    ])
      await cp(resolve('docs/examples', example), join(examples, example), { recursive: true });
    await writeFile(
      join(examples, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          jsx: 'react-jsx',
          target: 'ES2022',
          module: 'NodeNext',
          strict: true,
          noEmitOnError: true,
          rewriteRelativeImportExtensions: true,
          rootDir: '.',
          outDir: 'compiled',
          declaration: true,
        },
        include: ['*/src/**/*.ts', '*/src/**/*.tsx'],
      }),
    );
    await execFile(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: examples });
    const additional: (PackedArtifact & { id: string })[] = [];
    for (const id of runtimeExamples) {
      const directory = join(examples, id);
      if (id === 'greeting-service' || id === 'workbench') {
        await npm(['run', 'build'], { cwd: directory });
        const packed = parseNpmPackResult(
          (await npm(['pack', '--json', '--pack-destination', work], { cwd: directory })).stdout,
        );
        additional.push({ ...packed, id });
        continue;
      }
      await cp(join(examples, 'compiled', id, 'src'), join(directory, 'dist'), { recursive: true });
      const host = { types: './dist/plugin.d.ts', default: './dist/plugin.js' };
      const exports =
        id === 'browser-panel'
          ? { './host': host, './frontend/browser': { browser: './dist/browser/browser.js' } }
          : { '.': host };
      await writeFile(
        join(directory, 'package.json'),
        JSON.stringify({
          name: 'mini-harness-example-' + id,
          version: '1.0.0',
          type: 'module',
          exports,
          files: ['dist/'],
          peerDependencies: {
            [name]: '^' + manifest.version,
            ...(id === 'browser-panel' ? { react: '^19.0.0' } : {}),
          },
        }),
      );
      if (id === 'browser-panel') await bundleClient(directory, { browser: './src/web.tsx' });
      const packed = parseNpmPackResult(
        (await npm(['pack', '--json', '--pack-destination', work], { cwd: directory })).stdout,
      );
      additional.push({ ...packed, id });
    }
    // Independently published shared ESM library and consumer. Neither is a workspace package.
    const providerName = 'mini-harness-example-shared-provider';
    const consumerName = 'mini-harness-example-shared-consumer';
    const providerDirectory = join(examples, 'shared-provider');
    const consumerDirectory = join(examples, 'shared-consumer');
    const sharedSpecifier = providerName + '/library';
    await mkdir(providerDirectory);
    await mkdir(consumerDirectory);
    const remoteExample = resolve('docs/examples/remote-service/src');
    await cp(join(remoteExample, 'probe-contract.ts'), join(providerDirectory, 'probe-contract.ts'));
    await cp(join(remoteExample, 'probe-contract.ts'), join(consumerDirectory, 'probe-contract.ts'));
    await cp(join(remoteExample, 'probe.ts'), join(providerDirectory, 'probe.ts'));
    await cp(join(remoteExample, 'probe-consumer.ts'), join(consumerDirectory, 'probe-consumer.ts'));
    const sharedPackage = {
      version: '1.0.0',
      type: 'module',
      peerDependencies: { [name]: '^' + manifest.version },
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
          './probe': './probe.js',
        },
        files: ['declarations/', 'published-assets/', 'files.js', 'probe.js', 'probe-contract.js'],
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
    await execFile(process.execPath, [tsc, ...strict.slice(0, -1), 'files.ts', 'probe.ts'], {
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
      ],
      { cwd: installed, timeout: 240000 },
    );
    await writeFile(
      join(consumerDirectory, 'package.json'),
      JSON.stringify({
        ...sharedPackage,
        name: consumerName,
        peerDependencies: { ...sharedPackage.peerDependencies, [providerName]: '1.0.0', react: '^19.0.0' },
        exports: {
          './frontend/browser': { browser: './dist/browser/browser.js' },
          './frontend/probe': { browser: './dist/browser/probe.js' },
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
      import type {} from './probe-consumer.ts';
      export const inject = { 'remote.files': filesRemote, 'remote.workspaces': workspaceRemote, exampleProbe: null, sharedFixture: null, miniSlots: null };
      export async function apply(ctx: Context) {
        const [workspace] = await ctx['remote.workspaces'].list({});
        if (!workspace) throw new Error('Missing fixture workspace');
        await ctx['remote.files'].tree({ id: workspace.id });
        if (false) {
          // @ts-expect-error The contract requires a string workspace id.
          void ctx['remote.files'].tree({ id: 42 });
        }
        if (ctx.exampleProbe !== 'packed contract')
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
    await bundleClient(consumerDirectory, { browser: './web.tsx', probe: './probe-consumer.ts' });
    const consumerPack = parseNpmPackResult(
      (await npm(['pack', '--json', '--pack-destination', work], { cwd: consumerDirectory })).stdout,
    );
    additional.push({ ...providerPack, id: 'shared-provider' }, { ...consumerPack, id: 'shared-consumer' });
    const fixturePatches = parse(
      await readFile(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
    );
    const { id: providerId, ...modelConfig } = readProviderConfiguration(paths.home);
    const headlessHome = join(work, 'headless-home');
    await mkdir(headlessHome, { mode: 0o700 });
    await cp(join(paths.home, '.credentials.yaml'), join(headlessHome, '.credentials.yaml'));
    const headlessPatch = join(headlessHome, 'models.yml');
    await writeFile(
      headlessPatch,
      stringify([{ id: 'pi', config: { providers: { [providerId]: modelConfig } } }]),
    );
    const headless = await cliWithHome(
      headlessHome,
      'headless',
      '--patch',
      headlessPatch,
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
      'web',
      'plugin',
      'add',
      join(work, pluginPack.filename),
      ...additional.map(({ filename }) => join(work, filename)),
      '--no-audit',
      '--no-fund',
    );
    const profileDirectory = join(paths.home, 'profiles', 'web');
    const profileManifest = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
    assert.ok(profileManifest.dependencies[pluginPack.name]);
    assert.equal(await realpath(join(profileDirectory, 'node_modules', name)), await realpath(published));
    assert.equal(await realpath(join(paths.home, 'node_modules', name)), await realpath(published));
    await access(join(profileDirectory, 'node_modules', pluginPack.name, 'dist/plugin.js'));
    const profileFile = join(profileDirectory, 'cordis.patch.yml');
    await writeFile(
      profileFile,
      stringify([
        ...fixturePatches,
        { id: 'core:web-server', config: { port: 3837, libraries: [sharedSpecifier] } },
        {
          insert: [
            { id: 'task-notes', name: pluginPack.name + '/host' },
            { id: 'alternate-files', name: providerName + '/files', disabled: true },
            { id: 'remote-probe', name: providerName + '/probe' },
            {
              id: 'remote-probe-consumer',
              name: consumerName + '/frontend/probe',
              runtime: 'browser',
            },
            ...additional.map(({ id, name }) => {
              if (id === 'browser-panel')
                return { id, name: name + '/host', config: { replaceComposer: true } };
              if (id === 'greeting-service' || id === 'greeting-route') return { id, name };
              if (id === 'shared-provider' || id === 'shared-consumer') {
                return {
                  id,
                  name: name + '/frontend/browser',
                  runtime: 'browser',
                };
              }
              if (id === 'workbench') {
                return {
                  id,
                  name: name + '/frontend/browser',
                  runtime: 'browser',
                  disabled: true,
                };
              }
              return { id, name, disabled: true };
            }),
          ],
        },
      ]),
    );
    const port = await availablePort();
    const launch = await cli('web', '--cwd', paths.cwd, '--detached', '--port', String(port));
    assert.match(launch.stdout, /started independently/);
    started = true;
    const runningStatus = (await cli('status')).stdout;
    assert.match((await cli('web', '--help')).stdout, /--detached/);
    assert.match((await cli('headless', '--help')).stdout, /--prompt <text>/);
    assert.match((await cli('web', '--dump-config')).stdout, /core:web-server/);
    assert.equal((await cli('status')).stdout, runningStatus);
    await assert.rejects(cli('web', 'plugin', 'list'), /already running/);
    const origin = 'http://127.0.0.1:' + port;
    const token = /#token=([a-f0-9]{64})/.exec(launch.stdout)?.[1];
    assert.ok(token);
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const get = (path: string) => fetch(origin + path, { headers });
    const write = (path: string, method: string, body: unknown) =>
      fetch(origin + path, { method, headers, body: JSON.stringify(body) });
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
    const layout = bootstrap.ui.find(({ id }) => id === 'layout');
    assert.ok(layout?.browser && layout.styles?.[0]);
    assert.equal((await get(layout.browser)).status, 200);
    assert.equal((await get(layout.styles[0])).status, 200);
    const notes = bootstrap.ui.find(({ id }) => id === 'task-notes');
    assert.ok(notes);
    assert.equal(bootstrap.settings['task-notes']?.config.label, 'Progress update');
    const panel = bootstrap.ui.find(({ id }) => id === 'browser-panel');
    assert.ok(panel?.browser);
    const pageResponse = await get('/');
    assert.equal(pageResponse.status, 200);
    const bootstrapUrl = /<script type="module" src="([^"]+)"><\/script>/.exec(
      await pageResponse.text(),
    )?.[1];
    assert.ok(bootstrapUrl?.startsWith('/plugin-assets/'));
    assert.equal((await get(bootstrapUrl!)).status, 200);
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
      const stream = await fetch(origin + path + '/events?epoch=' + epoch + '&after=' + sequence, {
        headers,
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
    assert.match(await runIn(sessionId, { message: 'Pack smoke test' }), /Mock response/);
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
    const scope = 'session:' + scopedId;
    await configure([
      scopeComposition({
        [scope]: {
          isolate: { harnessRunExecution: true },
          config: [{ id: 'scoped-run-strategy', name: 'mini-harness-example-run-strategy' }],
        },
      }),
    ]);
    const scopedRun = await runIn(scopedId, { message: 'Installed run strategy' });
    assert.match(scopedRun, /Scoped echo: Installed run strategy/);
    assert.match(scopedRun, /Echo complete/);
    if (process.argv.includes('--browser')) {
      await configure([scopeComposition({ [scope]: null })]);
      await runIn(scopedId, {
        message: 'Select the mock model for the browser',
        model: { provider: 'local-mock', id: 'mock-model' },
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
        await configure([{ id: 'remote-probe', disabled: true }]);
        await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toHaveCount(0);
        await configure([{ id: 'remote-probe', disabled: false }]);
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
        await configure([{ id: 'browser-panel', disabled: true }]);
        await expect(replacement).toHaveCount(0);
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
        assert.equal((await get(panel.browser)).status, 404);
        const workbench = page.getByRole('textbox', { name: 'Workbench input' });
        await workbench.fill('Installed independent frontend');
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(page.getByText('Installed independent frontend', { exact: true })).toBeVisible();
      } finally {
        await browser.close();
      }
    }
    assert.match((await cli('status')).stdout, /is running/);
    assert.match((await cli('stop')).stdout, /stopped/);
    started = false;
    await cli(
      'web',
      'plugin',
      'remove',
      pluginPack.name,
      ...additional.map(({ name }) => name),
      '--no-audit',
      '--no-fund',
    );
    const afterRemoval = JSON.parse(await readFile(join(profileDirectory, 'package.json'), 'utf8'));
    for (const { name } of [pluginPack, ...additional]) {
      assert.ok(!afterRemoval.dependencies?.[name]);
      await assert.rejects(access(join(profileDirectory, 'node_modules', name)));
    }
    const output = process.env.MINI_HARNESS_PACK_OUTPUT;
    if (output) await cp(join(work, filename), output);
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
