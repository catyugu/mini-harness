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
import { stringify } from 'yaml';
import { parseNpmPackResult } from './npm-pack.ts';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import {
  createFixturePaths,
  createMockProvider,
  readProviderConfiguration,
} from '../test/support/mock-provider.ts';

const execFile = promisify(exec);
const npmPath =
  process.env.MINI_HARNESS_NPM_CLI ??
  resolve(
    dirname(process.execPath),
    process.platform === 'win32'
      ? 'node_modules/npm/bin/npm-cli.js'
      : '../lib/node_modules/npm/bin/npm-cli.js',
  );
await access(npmPath);
export const npm = (args: string[], options = {}) =>
  execFile(process.execPath, [npmPath, ...args], { timeout: 120000, ...options });

async function availablePort() {
  const listener = createServer();
  await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
  const address = listener.address();
  await new Promise<void>((done) => listener.close(() => done()));
  if (!address || typeof address === 'string') throw new Error('Missing local port');
  return address.port;
}

export interface InstalledPackage {
  work: string;
  installed: string;
  name: string;
  published: string;
  version: string;
  paths: ReturnType<typeof createFixturePaths>['paths'];
  cli(...args: string[]): Promise<{ stdout: string }>;
}

interface InstalledWeb {
  origin: string;
  token: string;
  request(path: string, init?: RequestInit): Promise<Response>;
}

export async function checkWeb(
  { cli, paths }: InstalledPackage,
  verify?: (web: InstalledWeb) => Promise<void>,
) {
  const port = await availablePort();
  try {
    const launch = await cli('web', '--cwd', paths.cwd, '--detached', '--port', String(port));
    assert.match(launch.stdout, /started independently/);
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
    const request = (path: string, init?: RequestInit) => fetch(origin + path, { ...init, headers });

    const bootstrap: BrowserBootstrap = await (await request('/api/bootstrap')).json();
    assert.equal(bootstrap.errors, undefined);
    const layout = bootstrap.ui.find(({ id }) => id === 'layout');
    assert.ok(layout?.browser && layout.styles?.[0]);
    assert.equal((await request(layout.browser)).status, 200);
    assert.equal((await request(layout.styles[0])).status, 200);
    const page = await request('/');
    assert.equal(page.status, 200);
    const script = /<script type="module" src="([^"]+)"><\/script>/.exec(await page.text())?.[1];
    assert.ok(script?.startsWith('/plugin-assets/'));
    assert.equal((await request(script!)).status, 200);

    await verify?.({ origin, token, request });
    assert.match((await cli('status')).stdout, /is running/);
    assert.match((await cli('stop')).stdout, /stopped/);
  } catch (error) {
    await cli('stop').catch(() => {});
    throw error;
  }
}

export async function checkPackage(
  verify: (installation: InstalledPackage) => Promise<void> = checkWeb,
  reply?: Parameters<typeof createMockProvider>[0],
) {
  const work = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'mini-harness-pack-'));
  const mock = await createMockProvider(reply);
  const installed = join(work, 'install');
  let fixtureRoot: string | undefined;
  try {
    const packed = await npm(['pack', '--json', '--pack-destination', work], { cwd: resolve('dist') });
    const { name, filename, files: normalFiles } = parseNpmPackResult(packed.stdout);
    for (const path of [
      'README.md',
      'SECURITY.md',
      'LICENSE',
      'THIRD_PARTY_NOTICES.md',
      'docs/plugins.md',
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
          !/^((?:dist|scripts|tests?)\/|(?:docs|examples)\/.*\.js$)/.test(path) &&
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
    const { root, paths } = createFixturePaths(mock.url, published);
    fixtureRoot = root;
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

    await verify({ work, installed, name, published, version: manifest.version, paths, cli });
    const output = process.env.MINI_HARNESS_PACK_OUTPUT;
    if (output) await cp(join(work, filename), output);
    console.log(filename + ' passed clean installation, CLI, browser assets and native agent smoke checks');
  } finally {
    await mock.close();
    await Promise.all([
      rm(work, { recursive: true, force: true }),
      fixtureRoot && rm(fixtureRoot, { recursive: true, force: true, maxRetries: 8 }),
    ]);
  }
}

if (import.meta.main) await checkPackage();
