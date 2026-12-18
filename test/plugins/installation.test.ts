import { writeClientFixture, installClientFixture } from '../support/plugin-fixture.ts';
import { expectStatus, fixture, editConfiguration } from '../support/api-fixture.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile as exec } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { ensureProfile } from '@mini-harness/profile';
import { gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { parse } from 'yaml';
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

const cases = [
  { name: 'Profile npm dependencies resolve ordinary modules and browser build output', direct: false },
];
if (
  process.env.MINI_HARNESS_PLAIN_NPM_PROBE === '1' ||
  (process.env.GITHUB_ACTIONS === 'true' &&
    process.platform === 'win32' &&
    process.version.startsWith('v24.'))
)
  cases.unshift({ name: 'Diagnostic: ordinary npm process with the same registry fixture', direct: true });
for (const { name: testName, direct } of cases)
  test(testName, { timeout: 45000 }, async (t) => {
    const { paths, root } = createFixturePaths('http://127.0.0.1:1/v1');
    const started = performance.now();
    const trace = (label: string) =>
      process.stderr.write(
        '[install-probe ' + (performance.now() - started).toFixed() + 'ms] ' + label + '\n',
      );
    const monitor = join(root, 'monitor.cjs');
    writeFileSync(
      monitor,
      `
const start = performance.now();
const trace = (label) => process.stderr.write('[child ' + (performance.now() - start).toFixed() + 'ms] ' + label + '\\n');
trace('initial node preload');
const fs = require('node:fs');
const native = require('node:module');
let modules = 0;
native.registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:')) modules++;
    if (url.endsWith('/npm/bin/npm-cli.js')) trace('enter npm cli; modules=' + modules);
    return next(url, context);
  },
});
process.once('beforeExit', (code) => trace('beforeExit ' + code + '; modules=' + modules));
process.once('exit', (code) => trace('exit event ' + code));
const exit = process.exit;
process.exit = (code) => {
  process.once('exit', () => fs.writeSync(2, '[child ' + (performance.now() - start).toFixed() + 'ms] all installed exit listeners returned\\n'));
  return exit.call(process, code);
};
setTimeout(() => trace('resources after 8s: ' + process.getActiveResourcesInfo().join(',')), 8000).unref();
`,
    );
    const packages = new Map<string, { version: string; bytes: Buffer; manifest: object }[]>();
    const tarballs = new Map<string, Buffer>();
    let origin: string;
    const registry = createServer((req, res) => {
      const path = decodeURIComponent(req.url ?? '/');
      trace('registry ' + req.method + ' ' + path);
      res.once('finish', () => trace('response ' + path + ' ' + res.statusCode));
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
    t.after(async () => {
      await app?.close();
      await new Promise<void>((done) => registry.close(() => done()));
      rmSync(root, { recursive: true, force: true });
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
    const npm =
      process.env.MINI_HARNESS_NPM_CLI ??
      resolve(
        dirname(process.execPath),
        process.platform === 'win32'
          ? 'node_modules/npm/bin/npm-cli.js'
          : '../lib/node_modules/npm/bin/npm-cli.js',
      );
    const cwd = direct ? ensureProfile('web', paths) : paths.cwd;
    const run = (...args: string[]) => {
      const operation = (direct ? 'plain npm ' : 'harness npm ') + args[0];
      const child = execFile(
        process.execPath,
        ['--require', monitor, ...(direct ? [npm] : [cli, 'web', 'plugin']), ...args],
        {
          env: { ...env, npm_config_install_links: 'false' },
          cwd,
          timeout: 12000,
        },
      );
      trace('begin ' + operation + ' pid=' + child.child.pid);
      child.child.stdout?.on('data', (data) => trace(operation + ' stdout ' + String(data).trim()));
      child.child.stderr?.on('data', (data) => {
        for (const line of String(data).split(/\r?\n/))
          if (line.startsWith('[child ')) {
            trace(operation + ' ' + line);
            if (
              !direct &&
              process.platform === 'win32' &&
              line.includes('all installed exit listeners returned')
            ) {
              const probe = setTimeout(() => {
                if (child.child.exitCode !== null || child.child.signalCode !== null) return;
                try {
                  process.kill(child.child.pid!, 0);
                  trace(operation + ' OS process still alive after all JS exit listeners');
                } catch (error) {
                  trace(operation + ' process probe: ' + (error as NodeJS.ErrnoException).code);
                }
              }, 150);
              probe.unref();
            }
          }
      });
      child.child.once('exit', (code, signal) => trace('exit ' + operation + ' ' + code + '/' + signal));
      return child;
    };

    function publish(name: string, version: string, files: Record<string, string>, dependencies?: object) {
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
      }
      const manifest = {
        name,
        version,
        type: 'module',
        dependencies,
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
export const inject = ["harnessRoutes"];
import { defineConfig } from '@catyugu/mini-harness/config-schema';
export const Config = defineConfig({ type: 'object', properties: { greeting: { type: 'string', 'x-public': true, 'x-editable': true } } });
import { label } from 'mini-setup-helper';
export const apply = (ctx) => { contributeFrontend(ctx, 'browser', '${name}/frontend/browser'); ctx.harnessRoutes.raw('GET', '/api/extensions/npm-plugin/label', () => label); };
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
      'private.js': 'export const privateValue = "not published";',
      'dist/browser/chunks/feature.mjs': 'export const feature = true;',
    };
    publish('mini-setup-helper', '1.0.0', {
      'index.js': 'export const label = "From dependency";',
    });
    publish(name, '1.0.0', files, { 'mini-setup-helper': '1.0.0' });
    const directory = join(paths.home, 'profiles', 'web');
    const profileFile = join(directory, 'cordis.patch.yml');
    const original = parse(readFileSync(profileFile, 'utf8'));
    await run('add', name + '@latest', '--no-audit', '--no-fund');
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    let lock = JSON.parse(readFileSync(join(directory, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/mini-setup-helper'].version, '1.0.0');
    assert.equal(lock.packages['node_modules/' + name].version, '1.0.0');
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'installed-by-npm')));
    publish(name, '1.1.0', files, { 'mini-setup-helper': '1.0.0' });
    await run('add', name + '@1.1.0', '--no-audit', '--no-fund', '--ignore-scripts');
    lock = JSON.parse(readFileSync(join(directory, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/' + name].version, '1.1.0');
    assert.ok(!existsSync(join(directory, 'node_modules', name, 'installed-by-npm')));
    assert.deepEqual(parse(readFileSync(profileFile, 'utf8')), original);
    writeJson(profileFile, [
      ...original,
      {
        insert: [
          {
            id,
            name: name,
            disabled: true,
            config: { greeting: 'preserved' },
          },
        ],
      },
    ]);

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
    const response = await request('/settings', 'PATCH', { patches: [{ id: id, disabled: false }] });
    assert.equal(response.status, 200, await response.text());
    assert.equal(await (await request('/extensions/' + id + '/label')).json(), 'From dependency');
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
    await run('remove', name, '--no-audit', '--no-fund');
    // npm dependency operations do not mutate the explicit Profile composition.
    assert.equal(
      parse(readFileSync(profileFile, 'utf8'))
        .flatMap((row: { insert?: { id: string; name: string }[] }) => row.insert ?? [])
        .find((entry: { id: string }) => entry.id === id).name,
      name,
    );
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    assert.equal(manifest.dependencies?.[name], undefined);
    assert.ok(!existsSync(join(directory, 'node_modules', name)));
  });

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
  const entry = async () => (await request('/bootstrap')).body.settings['config-visibility'];
  assert.deepEqual((await entry()).config, { label: 'Visible' });
  await request.expect(404, '/settings');
  await request.configure([{ id: 'config-visibility', config: { detail: 'Host-only data' } }]);
  assert.doesNotMatch(JSON.stringify((await request('/bootstrap')).body), /Host-only data/);
  assert.deepEqual((await entry()).config, { label: 'Visible' });
  assert.equal((await editConfiguration(request, 'config-visibility', { detail: 'Updated' })).status, 400);
  assert.equal((await editConfiguration(request, 'config-visibility', { label: 'Updated' })).status, 200);
  assert.deepEqual((await entry()).config, { label: 'Updated' });
});
