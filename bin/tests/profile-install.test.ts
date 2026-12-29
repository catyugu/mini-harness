import {
  expectStatus,
  expectPresent,
  createMiniHarnessServer,
  createFixturePaths,
  waitUntil,
} from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as exec } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { promisify, stripVTControlCharacters } from 'node:util';
import { parse } from 'yaml';
import { runTool } from '@mini-harness/tool-invocation';
import { readProfile } from '@mini-harness/cordis-include';
import { writeJson } from '@mini-harness/file-io';

const execFile = promisify(exec);

const cli = resolve('dist/bin/mini-harness.js');

/** Package tarballs served by the isolated registry. */
function fixtureTarball(files: Record<string, string>) {
  const blocks: Buffer[] = [];
  for (const [name, source] of Object.entries(files)) {
    const contents = Buffer.from(source);
    const header = Buffer.alloc(512);
    const path = 'package/' + name;
    assert.ok(Buffer.byteLength(path) < 100, 'Fixture path must fit a ustar header');
    header.write(path);
    header.write('0000644\0', 100);
    header.write(contents.length.toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156);
    header.write('0', 156);
    header.write('ustar\0' + '00', 257);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(header, contents, Buffer.alloc((512 - (contents.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

test(
  'Profile pnpm dependencies resolve ordinary modules and browser build output',
  { timeout: 90000 },
  async (t) => {
    const { paths, root } = createFixturePaths('http://127.0.0.1:1/v1');
    const packages = new Map<string, Record<string, object>>();
    const tarballs = new Map<string, Buffer>();
    let origin: string;
    const registry = createServer((req, res) => {
      const name = decodeURIComponent(req.url ?? '/').slice(1);
      const tarball = tarballs.get(name);
      if (tarball) return res.end(tarball);
      const versions = packages.get(name);
      if (!versions) return res.writeHead(404).end();
      const latest = Object.keys(versions).at(-1);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ name, 'dist-tags': { latest }, versions }));
    });
    let app: Awaited<ReturnType<typeof createMiniHarnessServer>> | undefined;
    let childClosed: Promise<void> | undefined;
    t.after(async () => {
      try {
        await childClosed;
        await app?.close();
      } finally {
        const closed = new Promise<void>((done) => registry.close(() => done()));
        registry.closeAllConnections();
        await closed;
        rmSync(root, { recursive: true, force: true });
      }
    });
    await new Promise<void>((done) => registry.listen(0, '127.0.0.1', done));
    const address = registry.address();
    assert.ok(address && typeof address === 'object');
    origin = 'http://127.0.0.1:' + address.port;
    const env = {
      ...process.env,
      MINI_HARNESS_HOME: paths.home,
    };
    const plugin = [cli, 'web', 'plugin', '--config.registry=' + origin];
    const run = (...args: string[]) => {
      t.diagnostic('pnpm ' + args.join(' '));
      const child = execFile(process.execPath, [...plugin, ...args], {
        env,
        cwd: paths.cwd,
        timeout: 45000,
        signal: t.signal,
        killSignal: 'SIGKILL',
      });
      childClosed = new Promise((resolve) => child.child.once('close', () => resolve()));
      return child;
    };

    function publish(name: string, version: string, files: Record<string, string>, fields: object) {
      const manifest = { name, version, type: 'module', ...fields };
      const bytes = fixtureTarball({ ...files, 'package.json': JSON.stringify(manifest) });
      const path = name + '/-/' + version + '.tgz';
      const dist = {
        tarball: origin + '/' + path,
        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      };
      tarballs.set(path, bytes);
      packages.set(name, { ...packages.get(name), [version]: { ...manifest, dist } });
    }

    const name = '@fixture/harness-plugin';
    const id = 'installed-plugin';
    const files = {
      'server/entry.mjs': `
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
export const inject = ["harnessRoutes", "harnessTools"];
import { defineConfig } from '@catyugu/mini-harness/config-schema';
export const Config = defineConfig({ type: 'object', properties: { greeting: { type: 'string', 'x-public': true, 'x-editable': true } } });
import { label, Context } from 'mini-setup-helper';
export const apply = (ctx) => { contributeFrontend(ctx, 'browser', '${name}/frontend/browser'); ctx.harnessRoutes.raw('GET', '/api/extensions/installed-plugin/label', () => ctx instanceof Context && label);
  ctx.harnessTools.register({ name: 'installed_label', description: 'Read label', access: 'always', parameters: { type: 'object', properties: {} },
    async execute() { return { state: 'finished', content: [{ type: 'text', text: label }] }; } }); };
`,
      'server/standalone.mjs': `
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
import { defineConfig } from '@catyugu/mini-harness/config-schema';
export const Config = defineConfig({ type: 'object', properties: { label: { type: 'string', 'x-public': true, 'x-editable': true } } });
export function apply(ctx) { contributeFrontend(ctx, 'browser', '${name}/standalone/frontend/browser'); }
`,
      'icon.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>',
      'locale/en.json': JSON.stringify({
        meta: {
          [name]: { title: 'Fixture plugin', description: 'Static package text' },
          [name + '/standalone']: { title: 'Fixture client' },
        },
      }),
      'dist/browser/main.js':
        "export const inject = ['miniPages']; export async function apply() { await import('./chunks/feature.mjs'); }",
      'dist/browser/palette.css': '.panel { color: inherit; }',
      'dist/browser/manifest.json': JSON.stringify({
        'main.js': {
          file: 'main.js',
          isEntry: true,
          css: ['palette.css'],
          dynamicImports: ['chunks/feature.mjs'],
        },
        'chunks/feature.mjs': { file: 'chunks/feature.mjs', isDynamicEntry: true },
      }),
      'unmanaged.yml': '[]',
      'private.js': 'export const privateValue = "not published";',
      'dist/browser/chunks/feature.mjs': 'export const feature = true;',
    };
    publish(
      'mini-setup-helper',
      '1.0.0',
      {
        'index.js':
          'export const label = "From dependency", {Context} = await import("@catyugu/mini-harness/cordis");',
      },
      { exports: './index.js' },
    );
    const publishPlugin = (version: string, file: string) => {
      const patch = './' + file;
      publish(
        name,
        version,
        { ...files, [file]: JSON.stringify([{ insert: [{ id, name }] }]) },
        {
          dependencies: { 'mini-setup-helper': '1.0.0' },
          miniHarness: { bundle: { patch } },
          scripts: { postinstall: "node -e \"require('node:fs').writeFileSync('ran-postinstall', 'yes')\"" },
          exports: {
            '.': './server/entry.mjs',
            './frontend/browser': './dist/browser/main.js',
            './standalone': './server/standalone.mjs',
            './standalone/frontend/browser': './dist/browser/main.js',
            './standalone/locale/en.json': './locale/en.json',
            './locale/en.json': './locale/en.json',
            './icon': './icon.svg',
            './unmanaged.yml': './unmanaged.yml',
            [patch]: patch,
          },
        },
      );
    };
    publishPlugin('1.0.0', 'first.yml');
    const directory = join(paths.home, 'profiles', 'web');
    const profileFile = join(directory, 'cordis.patch.yml');
    const original = [
      ...parse(readFileSync(profileFile, 'utf8')),
      { id, disabled: true, config: { greeting: 'preserved' } },
    ];
    writeJson(profileFile, original);
    const manifestFile = join(directory, 'package.json');
    const manifest = () => JSON.parse(readFileSync(manifestFile, 'utf8'));
    const bundles = (): string[] => manifest().miniHarness.profile.bundles;
    const expectBundles = async (expected: string[], ...args: string[]) => {
      await run(...args);
      assert.deepEqual(bundles(), expected);
    };
    const initial = bundles();
    await run('add', name + '@latest');
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    assert.deepEqual(bundles(), [...initial, name]);
    const locked = () => Object.keys(parse(readFileSync(join(directory, 'pnpm-lock.yaml'), 'utf8')).packages);
    assert.ok(locked().includes('mini-setup-helper@1.0.0'));
    assert.ok(locked().includes(name + '@1.0.0'));
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'ran-postinstall')));
    const manual = name + '/unmanaged.yml';
    const saved = manifest();
    saved.miniHarness.profile.bundles.push(manual);
    writeJson(manifestFile, saved);
    publishPlugin('1.1.0', 'next.yml');
    await run('update', name);
    assert.ok(locked().includes(name + '@1.1.0'));
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'ran-postinstall')));
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    await expectBundles([...initial, name, manual], 'add', name + '@1.1.0');

    app = await createMiniHarnessServer(paths);
    // Exercise the installed pnpm, its child, and the launcher's actual terminal.
    const probe = join(root, 'terminal.cjs');
    writeFileSync(
      probe,
      `if (![process.stdin, process.stdout, process.stderr].every(s => s.isTTY)) process.exit(2);
      if (process.argv.at(-1) !== 'link:./untouched') process.exit(3);
      process.stdin.on('data', input => console.error('read:' + String(input).trim()));
      console.log('stdout-ready', process.pid);`,
    );
    const terminalEnv = { ...env, MINI_HARNESS_HOME: join(root, 'terminal-home') };
    const terminal = app.runtime.ctx.harnessProcess.startTerminal?.(
      {
        file: process.execPath,
        args: [cli, 'web', 'plugin', 'exec', 'node', probe, '--', 'link:./untouched'],
        cwd: paths.cwd,
        env: terminalEnv,
      },
      t.signal,
    );
    assert.ok(terminal);
    let output = '',
      input = false,
      interrupted = false;
    t.signal.addEventListener('abort', () => t.diagnostic('pnpm terminal: ' + output), { once: true });
    for await (const chunk of terminal.output) {
      output = stripVTControlCharacters(output + chunk);
      if (!input && output.includes('stdout-ready')) input = terminal.write('hello\r');
      if (!interrupted && output.includes('read:hello')) {
        interrupted = terminal.write('\x03');
        const pid = Number(expectPresent(/stdout-ready (\d+)/.exec(output)?.[1], output));
        await waitUntil(() => {
          try {
            return !process.kill(pid, 0);
          } catch (error) {
            assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH');
            return true;
          }
        }, Boolean);
      }
      // Once the command has stopped, answer only complete native batch prompts.
      const confirm = 'Terminate batch job (Y/N)? ';
      while (interrupted && output.includes(confirm)) {
        assert.ok(terminal.write('Y\r'), output);
        // ConPTY may swallow the first reply while the batch prompt starts reading.
        const pending = (output = output.replace(confirm, '[sent batch reply] '));
        for (const delay of [250, 500, 1000])
          setTimeout(() => {
            if (output === pending && terminal.write('Y\r')) t.diagnostic('Retried unanswered batch prompt');
          }, delay).unref();
      }
    }
    assert.ok(interrupted, output);
    assert.notEqual((await terminal.finished).code, 0);
    await execFile(process.execPath, [cli, 'web', 'plugin', '--version'], {
      env: terminalEnv,
      signal: t.signal,
    });
    const port = await app.listen(0);
    const headers = { Authorization: 'Bearer ' + app.token, 'Content-Type': 'application/json' };
    const request = (path: string, method = 'GET', body?: object) =>
      fetch('http://127.0.0.1:' + port + '/api' + path, {
        method,
        headers,
        body: JSON.stringify(body),
      });
    const metadata = (await (await request('/plugins')).json()).find(
      (plugin: { id: string }) => plugin.id === id,
    );
    assert.equal(metadata.module, name, metadata.error);
    assert.equal(metadata.state, 'disabled');
    assert.equal(metadata.title, 'Fixture plugin');
    assert.equal(metadata.description, 'Static package text');
    assert.equal(
      metadata.icon,
      'data:image/svg+xml;base64,' + Buffer.from(files['icon.svg']).toString('base64'),
    );
    await expectStatus(request('/settings', 'PATCH', { patches: [{ id, disabled: false }] }));
    assert.equal(await (await request('/extensions/' + id + '/label')).json(), 'From dependency');
    const registered = app.runtime.ctx.harnessTools.list().find((tool) => tool.name === 'installed_label');
    assert.ok(registered);
    assert.deepEqual((await runTool(registered, 'installed', {})).content, [
      { type: 'text', text: 'From dependency' },
    ]);
    const bootstrap = await (await request('/bootstrap')).json();
    const entry = bootstrap.ui.find((entry: { id: string }) => entry.id === id);
    assert.deepEqual(bootstrap.settings[id].config, { greeting: 'preserved' });
    const asset = (path: string) => fetch('http://127.0.0.1:' + port + path);
    assert.equal(await (await asset(entry.browser)).text(), files['dist/browser/main.js']);
    const css = await asset(entry.styles[0]);
    assert.match(css.headers.get('Content-Type') ?? '', /^text\/css/);
    assert.equal(await css.text(), files['dist/browser/palette.css']);
    assert.equal((await asset(entry.browser.replace(/main\.js$/, 'private.js'))).status, 404);
    assert.equal(
      await (await asset(entry.browser.replace(/main\.js$/, 'chunks/feature.mjs'))).text(),
      files['dist/browser/chunks/feature.mjs'],
    );
    await expectStatus(request('/settings', 'PATCH', { patches: [{ id: id, disabled: true }] }));
    assert.equal((await asset(entry.browser)).status, 404);
    assert.equal((await asset(entry.styles[0])).status, 404);
    const standalone = 'installed-client';
    await expectStatus(
      request('/settings', 'PATCH', {
        patches: [
          {
            insert: [{ id: standalone, name: name + '/standalone', config: { label: 'independent client' } }],
          },
        ],
      }),
    );
    const clientMetadata = (await (await request('/plugins')).json()).find(
      (plugin: { id: string }) => plugin.id === standalone,
    );
    assert.equal(clientMetadata.title, 'Fixture client');
    assert.equal(clientMetadata.icon, metadata.icon);
    const independentProfile = await (await request('/bootstrap')).json();
    const independent = independentProfile.ui.find((item: { id: string }) => item.id === standalone);
    assert.deepEqual(independentProfile.settings[standalone].config, { label: 'independent client' });
    assert.equal((await asset(independent.browser)).status, 200);
    await expectStatus(request('/extensions/' + id + '/label'), 404);
    await app.close();
    app = undefined;
    const userPatch = readFileSync(profileFile, 'utf8');
    await expectBundles([...initial, manual], 'remove', name);
    assert.equal(readFileSync(profileFile, 'utf8'), userPatch);
    assert.equal(manifest().dependencies?.[name], undefined);
    assert.ok(!existsSync(join(directory, 'node_modules', name)));

    // The alias is a separate installed slot; its bundle still resolves the package's own exports.
    const alias = 'fixture-alias';
    writeJson(manifestFile, {
      ...manifest(),
      miniHarness: { profile: { ...manifest().miniHarness.profile, bundles: initial } },
    });
    writeJson(profileFile, original);
    await expectBundles([...initial, alias], 'add', alias + '@npm:' + name + '@1.1.0');
    app = await createMiniHarnessServer(paths);
    await app.runtime.ctx.harnessProfile.update([{ id, disabled: false }]);
    assert.ok(app.runtime.ctx.harnessTools.list().some((tool) => tool.name === 'installed_label'));
    await app.close();
    app = undefined;
    await expectBundles(initial, 'remove', alias);

    const relative = '.' + sep + 'linked plugin',
      linked = resolve(paths.cwd, relative);
    mkdirSync(linked);
    const patch = './bundle.yml';
    const pkg = {
      name: 'linked-plugin',
      version: '1.0.0',
      exports: { [patch]: patch },
      miniHarness: { bundle: { patch } },
    };
    writeJson(join(linked, 'package.json'), pkg);
    writeFileSync(
      join(paths.cwd, 'plain dependency.tgz'),
      fixtureTarball({ 'package.json': JSON.stringify({ name: 'plain', version: '1.0.0' }) }),
    );
    const plain = await run('add', 'file:./plain dependency.tgz');
    assert.match(plain.stderr, /plain: installed without a bundle/);
    const tarball = './bundle archive.tgz',
      packed = 'packed-plugin';
    writeFileSync(
      join(paths.cwd, tarball),
      fixtureTarball({
        'package.json': JSON.stringify({ ...pkg, name: packed }),
        'bundle.yml': '[]',
      }),
    );
    writeFileSync(join(linked, patch), 'not a patch list');
    await assert.rejects(
      run('add', tarball, 'link:' + relative),
      (error: Error & { code?: number }) => error.code === 1 && /[Pp]atch/.test(error.message),
    );
    assert.ok(manifest().dependencies[pkg.name]);
    assert.ok(manifest().dependencies[packed]);
    assert.deepEqual(bundles(), initial);
    writeFileSync(join(linked, patch), '[]');
    // Already installed is not newly added: re-add must not override the Profile selection.
    await expectBundles(initial, 'add', tarball, 'link:' + relative);
    await run('remove', pkg.name, packed);
    await expectBundles([...initial, pkg.name, packed], 'add', tarball, 'link:' + relative);
    const renamed = './renamed.yml';
    writeJson(join(linked, 'package.json'), {
      ...pkg,
      exports: { [renamed]: renamed },
      miniHarness: { bundle: { patch: renamed } },
    });
    writeFileSync(
      join(linked, renamed),
      JSON.stringify([{ insert: [{ id: 'renamed-bundle', name: pkg.name }] }]),
    );
    rmSync(join(linked, patch));
    assert.ok(readProfile(profileFile).plugins.some(({ id }) => id === 'renamed-bundle'));

    // pnpm commits the removal before validation of the remaining bundle fails.
    writeFileSync(join(linked, renamed), 'not a patch list');
    await assert.rejects(run('remove', packed), /[Pp]atch/);
    assert.ok(!Object.hasOwn(manifest().dependencies, packed));
    assert.deepEqual(bundles(), [...initial, pkg.name, packed]);
    writeFileSync(join(linked, renamed), '[]');
    await expectBundles([...initial, pkg.name], 'install', '--frozen-lockfile');
    await expectBundles([...initial, pkg.name, packed], 'add', tarball);

    const selected = manifest();
    const retained = [...initial, packed];
    selected.miniHarness.profile.bundles = retained;
    writeJson(manifestFile, selected);
    rmSync(join(directory, 'node_modules'), { recursive: true, force: true });
    await expectBundles(retained, 'install', '--frozen-lockfile');
    assert.ok(!existsSync(join(paths.cwd, 'package.json')));
    await expectBundles(retained, 'add', 'link:' + relative);
    await run('remove', pkg.name);
    await expectBundles([...retained, pkg.name], 'add', 'link:' + relative);
    writeJson(join(linked, 'package.json'), { ...pkg, miniHarness: {} });
    await assert.rejects(run('add', './missing.tgz'));
    assert.deepEqual(bundles(), [...retained, pkg.name]);
    await expectBundles(retained, 'update', packed);
    await expectBundles(initial, 'remove', packed, pkg.name);
  },
);
