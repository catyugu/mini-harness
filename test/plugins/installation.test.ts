import { writeClientFixture, installClientFixture } from '../support/plugin-fixture.ts';
import { expectStatus, fixture } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as exec } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { runTool } from '@mini-harness/tool-invocation';
import { readProfile } from '@mini-harness/cordis-include';
import { writeJson } from '@mini-harness/file-io';
import { createMiniHarnessServer } from '../support/profile.ts';
import { createFixturePaths } from '../support/mock-provider.ts';
import { parseNpmPackResult } from '../../scripts/npm-pack.ts';

const execFile = promisify(exec);
const cli = resolve('dist/bin/mini-harness.js');

/** A test registry serves synthetic packages, independent of the npm CLI used to install them. */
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

test('npm pack output accepts both array and npm 12 keyed objects', () => {
  const result = { name: 'probe-pkg', filename: 'probe-pkg-1.0.0.tgz', files: [{ path: 'package.json' }] };
  assert.deepEqual(parseNpmPackResult(JSON.stringify([result])), result);
  assert.deepEqual(parseNpmPackResult(JSON.stringify({ 'probe-pkg': result })), result);
  const { name: _name, ...keyed } = result;
  assert.deepEqual(parseNpmPackResult(JSON.stringify({ 'probe-pkg': keyed })), result);
  assert.throws(() => parseNpmPackResult('{}'), /Unexpected npm pack output/);
  assert.throws(
    () => parseNpmPackResult(JSON.stringify({ probe: { filename: '../unsafe.tgz' } })),
    /Unexpected npm pack output/,
  );
});

test(
  'Profile npm dependencies resolve ordinary modules and browser build output',
  { timeout: 45000 },
  async (t) => {
    const { paths, root } = createFixturePaths('http://127.0.0.1:1/v1');
    const packages = new Map<string, { version: string; bytes: Buffer; manifest: object }[]>();
    const tarballs = new Map<string, Buffer>();
    let origin: string;
    const registry = createServer((req, res) => {
      const path = decodeURIComponent(req.url ?? '/');
      const versions = packages.get(path.slice(1));
      const tarball = tarballs.get(path);
      if (tarball) return res.end(tarball);
      if (!versions) {
        res.writeHead(404);
        return res.end();
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(
        JSON.stringify({
          name: path.slice(1),
          'dist-tags': { latest: expectPresent(versions.at(-1), 'published package version').version },
          versions: Object.fromEntries(
            versions.map(({ version, manifest, bytes }) => [
              version,
              {
                ...manifest,
                dist: {
                  tarball: origin + path + '/-/' + version + '.tgz',
                  integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
                },
              },
            ]),
          ),
        }),
      );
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
      npm_config_registry: origin,
      npm_config_cache: join(root, 'npm-cache'),
      npm_config_fetch_retries: '0',
      npm_config_prefer_online: 'true',
      npm_config_ignore_scripts: 'true',
    };
    const run = (...args: string[]) => {
      const child = execFile(process.execPath, [cli, 'web', 'plugin', ...args], {
        env,
        cwd: paths.cwd,
        // The test owns the deadline; npm must exit successfully, not just print success.
        signal: t.signal,
        killSignal: 'SIGKILL',
      });
      childClosed = new Promise((resolve) => child.child.once('close', () => resolve()));
      return child;
    };

    function publish(
      name: string,
      version: string,
      files: Record<string, string>,
      dependencies?: object,
      patch?: string,
    ) {
      let exports: string | Record<string, string> = './index.js';
      if (!files['index.js']) {
        exports = {};
        if (files['server/entry.mjs']) exports['.'] = './server/entry.mjs';
        if (files['dist/browser/manifest.json']) exports['./frontend/browser'] = './dist/browser/main.js';
        if (files['server/standalone.mjs']) {
          exports['./standalone'] = './server/standalone.mjs';
          exports['./standalone/frontend/browser'] = './dist/browser/main.js';
          exports['./standalone/locale/en.json'] = './locale/en.json';
        }
        if (files['locale/en.json']) {
          exports['./locale/en.json'] = './locale/en.json';
        }
        if (files['icon.svg']) exports['./icon'] = './icon.svg';
        if (patch) {
          exports[patch] = patch;
          exports['./unmanaged.yml'] = './unmanaged.yml';
        }
      }
      const manifest = {
        name,
        version,
        type: 'module',
        dependencies,
        ...(patch && { miniHarness: { bundle: { patch } } }),
        exports,
        scripts: { postinstall: "node -e \"require('node:fs').writeFileSync('installed-by-npm', 'yes')\"" },
      };
      const bytes = fixtureTarball({ ...files, 'package.json': JSON.stringify(manifest) });
      tarballs.set('/' + name + '/-/' + version + '.tgz', bytes);
      packages.set(name, [...(packages.get(name) ?? []), { version, bytes, manifest }]);
    }

    const name = '@fixture/harness-plugin';
    const id = 'npm-plugin';
    const files = {
      'server/entry.mjs': `
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
export const inject = ["harnessRoutes", "harnessTools"];
import { defineConfig } from '@catyugu/mini-harness/config-schema';
export const Config = defineConfig({ type: 'object', properties: { greeting: { type: 'string', 'x-public': true, 'x-editable': true } } });
import { label } from 'mini-setup-helper';
export const apply = (ctx) => { contributeFrontend(ctx, 'browser', '${name}/frontend/browser'); ctx.harnessRoutes.raw('GET', '/api/extensions/npm-plugin/label', () => label);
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
    publish('mini-setup-helper', '1.0.0', {
      'index.js': 'export const label = "From dependency";',
    });
    const publishPlugin = (version: string, patch: string) =>
      publish(
        name,
        version,
        { ...files, [patch]: JSON.stringify([{ insert: [{ id, name }] }]) },
        { 'mini-setup-helper': '1.0.0' },
        './' + patch,
      );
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
    const initial = bundles();
    await run('add', name + '@latest', '--no-audit', '--no-fund');
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    assert.deepEqual(bundles(), [...initial, name]);
    let lock = JSON.parse(readFileSync(join(directory, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/mini-setup-helper'].version, '1.0.0');
    assert.equal(lock.packages['node_modules/' + name].version, '1.0.0');
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'installed-by-npm')));
    const manual = name + '/unmanaged.yml';
    const saved = manifest();
    saved.miniHarness.profile.bundles.push(manual);
    writeJson(manifestFile, saved);
    publishPlugin('1.1.0', 'next.yml');
    await run('update', name, '--no-audit', '--no-fund', '--ignore-scripts');
    lock = JSON.parse(readFileSync(join(directory, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/' + name].version, '1.1.0');
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'installed-by-npm')));
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    await run('add', name + '@1.1.0', '--no-audit', '--no-fund');
    assert.deepEqual(bundles(), [...initial, name, manual]);

    app = await createMiniHarnessServer(paths);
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
    const standalone = 'npm-client';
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
    await run('remove', name, '--no-audit', '--no-fund');
    assert.deepEqual(bundles(), [...initial, manual]);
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
    await run('add', alias + '@npm:' + name + '@1.1.0', '--no-audit', '--no-fund');
    assert.deepEqual(bundles(), [...initial, alias]);
    app = await createMiniHarnessServer(paths);
    await app.runtime.ctx.harnessProfile.update([{ id, disabled: false }]);
    assert.ok(app.runtime.ctx.harnessTools.list().some((tool) => tool.name === 'installed_label'));
    await app.close();
    app = undefined;
    await run('remove', alias);
    assert.deepEqual(bundles(), initial);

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
    assert.match((await run('add', './plain dependency.tgz')).stderr, /plain: installed without a bundle/);
    await assert.rejects(run('add', './missing.tgz'));
    assert.deepEqual(bundles(), initial);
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
      run('--registry', origin, 'add', tarball, 'link:' + relative, '--loglevel', 'error'),
      (error: Error & { code?: number }) => error.code === 1 && /installed, not mounted/.test(error.message),
    );
    assert.ok(manifest().dependencies[pkg.name]);
    assert.ok(manifest().dependencies[packed]);
    assert.deepEqual(bundles(), initial);
    writeFileSync(join(linked, patch), '[]');
    // A failed declaration can be corrected and added again without an uninstall.
    await run('add', '--no-audit', tarball, 'link:' + relative);
    const enabled = [...initial, pkg.name, packed];
    assert.deepEqual(bundles(), enabled);
    await run('add', '--user-agent', relative, relative);
    assert.deepEqual(bundles(), enabled);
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

    const selected = manifest();
    const retained = [...initial, packed];
    selected.miniHarness.profile.bundles = retained;
    writeJson(manifestFile, selected);
    rmSync(join(directory, 'node_modules'), { recursive: true, force: true });
    for (const flags of [
      [],
      ['--ignore-scripts', '--no-audit', '--no-fund'],
      [
        '--registry',
        origin,
        '--loglevel',
        'error',
        '--user-agent',
        'link:' + relative,
        '--no-audit',
        '--no-fund',
      ],
    ]) {
      await run('install', ...flags);
      assert.deepEqual(bundles(), retained);
      assert.ok(!existsSync(join(paths.cwd, 'package.json')));
    }
    await run('update', pkg.name);
    assert.deepEqual(bundles(), retained);
    await run('add', '--no-save', relative);
    assert.deepEqual(bundles(), retained);
    await run('add', '--package-lock-only', relative);
    assert.deepEqual(bundles(), retained);
    await run('add', relative);
    assert.deepEqual(bundles(), [...retained, pkg.name]);
    writeJson(join(linked, 'package.json'), { ...pkg, miniHarness: {} });
    await run('update', packed);
    assert.deepEqual(bundles(), [...retained, pkg.name]);
    await run('update', pkg.name);
    assert.deepEqual(bundles(), retained);
    await run('remove', packed, pkg.name);
    assert.deepEqual(bundles(), initial);
  },
);

test('local modules mount and unmount without a separate installer', async (t) => {
  const { paths, request, base } = await fixture(t);
  const folder = join(paths.plugins, 'local-module');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'plugin.js'),
    `
export const inject = ['harnessRoutes'];
import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
export function apply(ctx, config) {
  contributeFrontend(ctx, 'browser', 'local-module/frontend/browser');
  ctx.harnessRoutes.raw('POST', '/api/extensions/local-module/echo', async ({ body }) => ({ echo: await body() }));
  if (config.fail) throw new Error('Setup failed after registering a route');
}
`,
  );
  writeClientFixture(folder, 'export function apply() {}');
  installClientFixture(paths, 'local-module');
  const route = '/extensions/local-module/echo';
  const id = 'local-module';
  await request.expect(404, route, 'POST', { value: 1 });
  await request.configure([
    {
      insert: [
        {
          id,
          name: 'local-module',
        },
      ],
    },
  ]);
  const browser = (await request('/bootstrap')).body.ui.find(
    (entry: { id: string }) => entry.id === id,
  ).browser;
  assert.equal((await fetch(base + browser)).status, 200);
  assert.deepEqual((await request(route, 'POST', { value: 1 })).body, { echo: { value: 1 } });
  const failure = await request.configure([{ id: id, config: { fail: true } }], 400);
  assert.match(failure.body.error, /Setup failed after registering a route/);
  assert.deepEqual((await request(route, 'POST', { value: 2 })).body, { echo: { value: 2 } });
  await request.configure([{ id: id, disabled: true }]);
  await request.expect(404, route, 'POST', { value: 2 });
  assert.equal((await fetch(base + browser)).status, 404);
  assert.ok(existsSync(folder));
});

test('browser entries receive and edit only their public configuration', async (t) => {
  const { paths, request } = await fixture(t);
  const folder = join(paths.plugins, 'config-visibility');
  mkdirSync(folder);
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
