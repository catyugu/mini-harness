import { firstPartyReferences } from './module-bindings.ts';
import {
  scopeComposition,
  readEventsUntil,
  createFixturePaths,
  fixtureProfileFile,
  createMockProvider,
  readProviderConfiguration,
} from '@mini-harness/test-support';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { moduleReferences } from '@mini-harness/package-assembly';
import { execFile as exec } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { buffer as consume } from 'node:stream/consumers';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { parseNpmPackResult } from './npm-pack.ts';
import type { BrowserBootstrap } from '@mini-harness/browser-profile/shared';
import { isRunning, type SessionSnapshot } from '@mini-harness/conversation-stream';

const execFile = promisify(exec);
async function compileFixture(cwd: string, entries: string[], flags: string[] = []) {
  for (const path of entries)
    firstPartyReferences(
      ts.createSourceFile(path, await readFile(join(cwd, path), 'utf8'), ts.ScriptTarget.Latest, true),
    );
  return execFile(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      ...flags,
      ...entries,
    ],
    { cwd },
  );
}
// npm still creates and installs the release artifact itself.
const npmPath = resolve(
  dirname(process.execPath),
  process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js',
);
const npm = (args: string[], options = {}) =>
  execFile(process.execPath, [npmPath, ...args], { timeout: 120000, ...options });

const readJsonFile = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const packInto = async (cwd: string, destination: string) =>
  parseNpmPackResult((await npm(['pack', '--json', '--pack-destination', destination], { cwd })).stdout);
const installDependencies = (cwd: string, ...args: string[]) =>
  npm(['install', '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund', ...args], {
    cwd,
    timeout: 240000,
  });

interface InstalledPackage {
  work: string;
  installed: string;
  name: string;
  published: string;
  version: string;
  tarball: string;
  paths: ReturnType<typeof createFixturePaths>['paths'];
  cli(...args: string[]): Promise<{ stdout: string }>;
}

function launcher(installed: string) {
  return (home: string, ...args: string[]) =>
    execFile(
      process.execPath,
      [join(installed, 'node_modules/@catyugu/mini-harness/bin/mini-harness.js'), ...args],
      {
        cwd: installed,
        env: { ...process.env, MINI_HARNESS_HOME: home },
        timeout: 120000,
      },
    );
}

interface InstalledWeb {
  origin: string;
  token: string;
  request(path: string, init?: RequestInit): Promise<Response>;
}

async function checkWeb({ cli, paths }: InstalledPackage, verify?: (web: InstalledWeb) => Promise<void>) {
  try {
    const launch = await cli('web', '--cwd', paths.cwd, '--detached', '--port', '0');
    assert.match(launch.stdout, /started independently/);
    const runningStatus = (await cli('status')).stdout;
    assert.match((await cli('web', '--help')).stdout, /--detached/);
    assert.match((await cli('headless', '--help')).stdout, /--prompt <text>/);
    assert.match((await cli('web', '--dump-config')).stdout, /core:web-server/);
    assert.equal((await cli('status')).stdout, runningStatus);
    await assert.rejects(cli('web', 'plugin', 'list'), /Offline maintenance/);
    const announced = /(http:\/\/127\.0\.0\.1:\d+)\/#token=([a-f0-9]{64})/.exec(launch.stdout);
    assert.ok(announced?.[1] && announced[2], 'Detached Host must announce its bound port and token');
    const [, origin, token] = announced;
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
    const html = await page.text();
    const startup = /<script type="module" nonce="([^"]+)">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(startup && page.headers.get('content-security-policy')?.includes("'nonce-" + startup[1] + "'"));
    const entry = /from ['"]([^'"]+)['"]/.exec(startup[2]!)?.[1];
    assert.equal(entry, '@catyugu/mini-harness/web-app/client');
    const map = /<script type="importmap" nonce="[^"]+">([^<]+)<\/script>/.exec(html);
    assert.ok(map);
    const script = JSON.parse(map[1]!).imports[entry!] as string;
    assert.ok(script.startsWith('/plugin-assets/'));
    assert.equal((await request(script!)).status, 200);

    await verify?.({ origin, token, request });
    assert.match((await cli('status')).stdout, /is running/);
    assert.match((await cli('stop')).stdout, /stopped/);
  } catch (error) {
    await cli('stop').catch(() => {});
    throw error;
  }
}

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
  const examples = join(work, 'plugin-examples');
  const pnpmPath = process.env.npm_execpath;
  assert.ok(pnpmPath, 'Run pnpm run test:examples to use the project pnpm');
  const pnpm = (cwd: string, ...args: string[]) =>
    execFile(process.execPath, [pnpmPath, ...args], { cwd, timeout: 240000 });
  const buildExample = async (id: string) => {
    const directory = join(examples, id);
    await cp(join(published, 'examples', id), directory, { recursive: true });
    await pnpm(directory, 'add', '--prefer-offline', '-D', installation.tarball);
    await pnpm(directory, 'run', 'build');
    const { stdout } = await pnpm(directory, 'pack', '--json', '--pack-destination', work);
    return JSON.parse(stdout) as { name: string; filename: string };
  };
  const notesPack = await buildExample('task-notes');
  const greetingPack = await buildExample('greeting-service');
  await pnpm(join(examples, 'greeting-service'), 'test');
  const modelPack = await buildExample('model-provider');
  await compileFixture(join(examples, 'model-provider'), ['src/run.ts'], ['--noEmit']);
  const workbenchPack = await buildExample('workbench');

  // Independently published shared ESM library and consumer. Neither is a workspace package.
  const providerName = 'mini-harness-example-shared-provider';
  const consumerName = 'mini-harness-example-shared-consumer';
  const providerDirectory = join(installed, 'shared-provider');
  const consumerDirectory = join(installed, 'shared-consumer');
  const sharedSpecifier = providerName + '/library';
  const targets = ['home', 'profile'] as const;
  const providers = {
    files: `
    import type { RoutePort } from '@catyugu/mini-harness/transport';
    import type { WorkspacePort } from '@catyugu/mini-harness/workspaces';
    import { filesRemote, type FilesPort } from '@catyugu/mini-harness/files/shared';
    export const inject = ['harnessRoutes', 'harnessFiles', 'harnessWorkspaces'];
    export function apply({harnessRoutes:routes,harnessWorkspaces:workspaces,harnessFiles:files}:{
      harnessRoutes:Pick<RoutePort,'expose'>;harnessWorkspaces:Pick<WorkspacePort,'files'>;harnessFiles:FilesPort;
    }) {
      routes.expose(filesRemote, {
        tree: async ({ id, sessionId, path = '.' }, { signal }) =>
          files.tree(await workspaces.files(id, sessionId ?? null, signal), path),
        search: async ({ id, sessionId, q = '' }, { signal }) =>
          files.search(await workspaces.files(id, sessionId ?? null, signal), q, signal),
      });
    }
    `,
    projection: `
    import type { Plugin } from '@catyugu/mini-harness/cordis';
    import type { ProjectedMessage } from '@catyugu/mini-harness/run-hooks';
    const note: ProjectedMessage = {message:{role:'user',timestamp:0,content:[{type:'text',text:'Synthetic context'}]}};
    export default {apply(ctx) {
      ctx.on('runs/project-messages', entries => [...entries,note]);
    }} satisfies Plugin.Object;
    `,
    skills: `
    import type { Plugin } from '@catyugu/mini-harness/cordis';
    import type { Skills } from '@catyugu/mini-harness/skills';
    const skills: Skills = { async list() { return [{name:'external-skill',description:'Installed Skills provider'}]; } };
    export default {provide:['harnessSkills'],apply(ctx){ctx.provide('harnessSkills',skills)}} satisfies Plugin.Object;
  `,
    'memory-attachments': `
    import { createHash } from 'node:crypto';
    import { Readable } from 'node:stream';
    import { buffer } from 'node:stream/consumers';
    import type { Plugin } from '@catyugu/mini-harness/cordis';
    import type { Attachments } from '@catyugu/mini-harness/attachments';
    export default { provide: ['harnessAttachments'], apply(ctx) {
      const objects = new Map<string, Buffer>();
      const store: Attachments = {
        async save(input,size,signal) {
          const bytes=await buffer(Readable.from(input,{signal})); if(bytes.length!==size)throw Error('Incorrect length');
          const id=createHash('sha256').update(bytes).digest('hex'); objects.set(id,bytes);
          return {id,size,imageType:undefined};
        },
        stat(id){const bytes=objects.get(id);return bytes && {size:bytes.length};},
        open(id){const bytes=objects.get(id);return bytes && {size:bytes.length,body:Readable.from([bytes])};},
      };
      ctx.provide('harnessAttachments',store);
    }} satisfies Plugin.Object;
  `,
    'memory-sessions':
      "export { memorySessionPersistence as default } from '@catyugu/mini-harness/test-support';",
  };
  const hostModules = [...Object.keys(providers), ...targets];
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
    import type { Context } from '@catyugu/mini-harness/cordis';
    import './shared.css';
    export function provideShared(ctx: Context) { ctx.provide('sharedFixture', shared); }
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
    export {provideShared as apply} from './library.ts';
    export const provide = ['sharedFixture'];
  `,
  );
  await compileFixture(
    providerDirectory,
    ['library.ts', 'web.ts'],
    ['--allowImportingTsExtensions', '--declaration', '--emitDeclarationOnly', '--outDir', 'types'],
  );
  await bundleClient(providerDirectory, { library: './library.ts', browser: './web.ts' });
  const browserManifest = () => readFile(join(providerDirectory, 'dist/browser/manifest.json'), 'utf8');
  const firstBuild = await browserManifest();
  await writeFile(join(providerDirectory, 'shared.css'), '.shared-fixture { color: rgb(1, 2, 3); }');
  await bundleClient(providerDirectory, { library: './library.ts', browser: './web.ts' });
  assert.notEqual(await browserManifest(), firstBuild);
  await rename(join(providerDirectory, 'dist/browser'), join(providerDirectory, 'published-assets'));
  await rename(join(providerDirectory, 'types'), join(providerDirectory, 'declarations'));
  await writeFile(
    join(providerDirectory, 'package.json'),
    JSON.stringify({
      ...sharedPackage,
      name: providerName,
      dependencies: {
        typebox: (await readJsonFile(join(published, 'package.json'))).dependencies.typebox,
      },
      exports: {
        './library': {
          types: './declarations/library.d.ts',
          browser: './published-assets/library.js',
        },
        './frontend/browser': { browser: './published-assets/browser.js' },
        ...Object.fromEntries(hostModules.map((key) => ['./' + key, './' + key + '.js'])),
      },
      files: ['declarations/', 'published-assets/', ...hostModules.map((key) => key + '.js')],
    }),
  );
  for (const target of targets)
    await writeFile(
      join(providerDirectory, target + '.js'),
      `
      import { defineConfig } from '@catyugu/mini-harness/config-schema';
      import { Type } from 'typebox';
      export default {Config:defineConfig(Type.Object({label:Type.String({default:'initial','x-public':true,'x-editable':true})},{'x-config-target':'${target}'})),apply(){}};
    `,
    );
  for (const [id, source] of Object.entries(providers)) {
    const entry = id + '.ts';
    await writeFile(join(providerDirectory, entry), source);
    await compileFixture(providerDirectory, [entry]);
  }
  await writeFile(
    join(providerDirectory, 'unowned.ts'),
    `
    import type { Context } from '@catyugu/mini-harness/cordis';
    declare const ctx: Context;
    ctx.harnessSkills.list('.');
  `,
  );
  await assert.rejects(
    compileFixture(providerDirectory, ['unowned.ts'], ['--noEmit']),
    (error: { stdout?: string }) => !!error.stdout?.includes("Property 'harnessSkills' does not exist"),
  );
  const providerPack = await packInto(providerDirectory, work);
  await installDependencies(
    installed,
    '--no-save',
    join(work, providerPack.filename),
    resolve(work, greetingPack.filename),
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
    import { SIDEBAR_FOOTER } from '@catyugu/mini-harness/ui-layout';
    import { useState } from 'react';
    import { shared } from '${sharedSpecifier}';
    import type { SlotPort } from '@catyugu/mini-harness/ui-slots';
    import { filesRemote } from '@catyugu/mini-harness/files/shared';
    import { workspaceRemote } from '@catyugu/mini-harness/workspaces';
    import { greetingRemote } from '${greetingPack.name}/remote';
    declare module '@catyugu/mini-harness/ui-slots' {
      interface SlotFactoryMap {
        'example.readout': {scope:'root';props:{label:string};slots:{accessory:{scope:'root';props:{label:string}}}};
      }
    }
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
      slots.registerFactory({ name:'example.readout',scope:'root',slots:{accessory:{scope:'root'}} },
        ({label,useFactorySlot}) => {
          const Accessory=useFactorySlot('accessory',({label})=><small>Default {label}</small>);
          return <Accessory label={label}/>;
        });
      slots.inject(SIDEBAR_FOOTER, () => slots.register(
        { name: SIDEBAR_FOOTER, id: 'shared-fixture' },
        function SharedFixture({renderFactorySlot}) {
          const [value, setValue] = useState(shared.value);
          return <>{renderFactorySlot('example.readout',{label:'one'})}{renderFactorySlot('example.readout',{label:'two'},{slots:{accessory:({label})=><small>Local {label}</small>}})}<button className="shared-fixture" onClick={() => setValue(++shared.value)}>Shared fixture {value}</button></>;
        },
      ));
    }
  `,
  );
  await compileFixture(
    consumerDirectory,
    ['web.tsx'],
    ['--noEmit', '--jsx', 'react-jsx', '--customConditions', 'browser'],
  );
  await bundleClient(consumerDirectory, { browser: './web.tsx' });
  const consumerPack = await packInto(consumerDirectory, work);
  const plugins = [notesPack, greetingPack, modelPack, workbenchPack, providerPack, consumerPack];
  const profileFile = fixtureProfileFile(paths.home);
  const fixturePatches = parse(await readFile(profileFile, 'utf8'));
  const webManifest = join(paths.home, 'profiles', 'web', 'package.json');
  const web = await readJsonFile(webManifest);
  web.miniHarness.inspect = { profiles: ['headless'] };
  await writeFile(webManifest, JSON.stringify(web));
  await cli('web', 'plugin', 'add', ...plugins.map(({ filename }) => resolve(work, filename)));
  const profileDirectory = join(paths.home, 'profiles', 'web');
  const profileManifest = await readJsonFile(join(profileDirectory, 'package.json'));
  assert.deepEqual(profileManifest.miniHarness.inspect, web.miniHarness.inspect);
  for (const plugin of plugins) assert.ok(profileManifest.dependencies[plugin.name]);
  assert.equal(profileManifest.dependencies[name], undefined);
  for (const dir of [profileDirectory, paths.home])
    await assert.rejects(access(join(dir, 'node_modules', name)), { code: 'ENOENT' });
  await access(join(profileDirectory, 'node_modules', notesPack.name, 'dist/plugin.js'));
  // Exercise the relocated package through its own Profile and tool implementations.
  const require = createRequire(join(installed, 'package.json'));
  const { bootProfile, ensureProfile }: typeof import('@mini-harness/profile') = await import(
    pathToFileURL(require.resolve(name + '/profile')).href
  );
  // Hot replacement must change the service used by the running Host, not just resolve an import.
  const replaces = await bootProfile('web', paths, { interactive: false, shutdown() {} });
  try {
    const { ctx } = replaces;
    const baseline = await ctx.harnessSessions.create();
    for (const [id, alternate] of [
      ['session-fs', 'memory-sessions'],
      ['attachments', 'memory-attachments'],
    ] as const) {
      await ctx.harnessProfile.update([
        { id, disabled: true },
        { insert: [{ id: alternate, name: providerName + '/' + alternate }] },
      ]);
      if (id === 'session-fs') {
        assert.equal(ctx.harnessSessions.get(baseline.id), undefined);
        const session = await ctx.harnessSessions.create();
        assert.equal(ctx.harnessSessionPersistence.stat(session.id)?.record.id, session.id);
      } else {
        assert.equal(ctx.harnessSessions.get(baseline.id)?.id, baseline.id);
        const bytes = Buffer.from('third-party storage');
        const { id: content } = await ctx.harnessAttachments.save(
          (async function* () {
            yield bytes;
          })(),
          bytes.length,
          new AbortController().signal,
        );
        assert.equal(ctx.harnessAttachments.stat(content)?.path, undefined);
        const original = ctx.harnessAttachments.open(content);
        assert.ok(original);
        assert.deepEqual(await consume(original.body), bytes);
      }
      await ctx.harnessProfile.update([
        { id: alternate, disabled: true },
        { id, disabled: false },
      ]);
      await ctx.harnessProfile.remove([alternate]);
      assert.equal(ctx.harnessSessions.get(baseline.id)?.id, baseline.id);
    }
  } finally {
    await replaces.close();
  }
  const { runTool }: typeof import('@mini-harness/tool-invocation') = await import(
    pathToFileURL(require.resolve(name + '/tool-invocation')).href
  );
  await cli('headless', 'plugin', 'add', join(work, providerPack.filename));
  const headless = join(ensureProfile('headless', paths), 'package.json');
  const config = await readJsonFile(headless);
  config.miniHarness.inspect = { profiles: ['web'] };
  await writeFile(headless, JSON.stringify(config));
  const expected = await readJsonFile(join(examples, 'workbench/package.json'));
  const address = 'packages/profile:web/' + workbenchPack.name + '@' + expected.version;
  async function inspect(profile: string, removed = false) {
    const app = await bootProfile(profile, paths, { interactive: false, shutdown() {} });
    try {
      const { ctx } = app;
      if (profile === 'headless') {
        assert.equal(ctx.get('harnessRoutes'), undefined);
        const baseline = await ctx.harnessSkills.list(paths.cwd);
        await ctx.harnessProfile.update([
          { id: 'skills', disabled: true },
          { insert: [{ id: 'external-skills', name: providerName + '/skills' }] },
        ]);
        assert.equal((await ctx.harnessSkills.list(paths.cwd))[0]?.name, 'external-skill');
        await ctx.harnessProfile.remove(['external-skills']);
        await ctx.harnessProfile.update([{ id: 'skills', disabled: false }]);
        assert.deepEqual(await ctx.harnessSkills.list(paths.cwd), baseline);
      }
      const { id } = await ctx.harnessSessions.create();
      const caller = await ctx.harnessProfileScopes.resolve(`session:${id}`);
      const tool = caller
        .get('harnessTools')
        ?.list(id)
        .find((t) => t.name === 'inspect');
      assert.ok(tool);
      const read = async (path: string, expected = 'finished') => {
        const {
          state,
          content: [part],
        } = await runTool(tool, 'inspect', { path });
        assert.ok(part?.type === 'text');
        assert.equal(state, expected, path + ': ' + part.text);
        return part.text;
      };
      assert.equal(
        await read('runtime'),
        name + '@' + version + '\nProfile: ' + profile + '\nInstance: ' + ctx.harnessLaunch.instanceId,
      );
      assert.ok(!(await read('plugins')).includes(workbenchPack.name));
      assert.equal((await read('packages')).includes(address), !removed);
      if (removed) {
        await read(address, 'error');
        return;
      }
      const details = await read(address);
      assert.ok(details.includes(workbenchPack.name + '/host · types: '));
      for (const subpath of ['/frontend/browser', '/frontend/workbench'])
        assert.ok(details.includes(workbenchPack.name + subpath + ' · browser · no types'));
      const types = /\/host · types: (\S+)/.exec(details);
      assert.ok(types);
      assert.match(await read(types[1]!), /function apply\(/);
      const release = await read('packages/' + name);
      assert.match(release, /\/turn-agent · types: \S+ · default/);
      assert.match(release, /\/turn-agent\/frontend\/browser · types: \S+ · browser/);
      await read('packages/release/' + name + '@' + version + '/docs/reference/index.json', 'error');
      if (profile === 'web') {
        const noDeclaration = '\nNo matching package-name declaration in this Profile.';
        assert.ok(details.endsWith(noDeclaration));
        const metadata = details.slice(0, -noDeclaration.length);
        for (const target of targets) {
          const id = 'scope-' + target;
          await ctx.harnessProfile.update([{ insert: [{ id, name: providerName + '/' + target }] }]);
          assert.deepEqual(JSON.parse(await read('plugins/' + id + '/config')).label.writeTargets, [target]);
        }
        const entry = 'plugins/probe';
        await ctx.harnessProfile.update([{ insert: [{ id: 'probe', name: workbenchPack.name + '/host' }] }]);
        try {
          for (const disabled of [true, false]) {
            await ctx.harnessProfile.update([{ id: 'probe', disabled }]);
            assert.ok((await read(entry)).includes(disabled ? 'disabled' : 'active'));
            assert.equal(
              await read(address),
              metadata + '\nProfile declarations using this name (not proof of origin):\n' + entry,
            );
          }
        } finally {
          await ctx.harnessProfile.remove(['probe']);
        }
        assert.equal(await read(address), details);
        return metadata;
      }
      return details;
    } finally {
      await app.close();
    }
  }
  assert.equal(await inspect('headless'), await inspect('web'));
  await writeFile(
    profileFile,
    stringify([
      ...fixturePatches,
      { id: 'core:web-server', config: { port: 3837, libraries: [sharedSpecifier] } },
      {
        insert: [
          {
            id: 'journal',
            name: notesPack.name + '/host',
            config: { author: 'Alice', credentialKey: 'notes-token' },
          },
          { id: 'greeting-route', name: greetingPack.name + '/route' },
          { id: 'greeting-service', name: greetingPack.name },
          { id: 'browser-panel', name: workbenchPack.name + '/host', config: { replaceComposer: true } },
          {
            id: 'workbench',
            name: workbenchPack.name + '/frontend/workbench',
            runtime: 'browser',
            disabled: true,
          },
          ...targets.map((key) => ({ id: 'scope-' + key, name: providerName + '/' + key })),
          { id: 'context-fixture', name: providerName + '/projection', disabled: true },
          { id: 'alternate-files', name: providerName + '/files', disabled: true },
          { id: 'external-skills', name: providerName + '/skills', disabled: true },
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
    for (const target of targets) {
      const path = '/api/settings/plugins/scope-' + target;
      const { version } = await (await get(path + '?target=' + target)).json();
      const save = (target: string, label: string) =>
        write(path, 'PUT', { target, version, config: { label } });
      assert.equal((await save(target === 'home' ? 'profile' : 'home', 'rejected')).status, 400);
      assert.equal((await save(target, 'accepted')).status, 200);
      assert.equal((await (await get(path + '?target=' + target)).json()).config.label, 'accepted');
    }
    const current = await (await get('/api/settings/plugins/journal?target=profile')).json();
    assert.deepEqual(current.config, { label: 'Task progress', author: 'Alice' });
    assert.deepEqual(current.override, {});
    const updateJournal = (config: Record<string, string>) =>
      write('/api/settings/plugins/journal', 'PUT', { target: 'profile', version: current.version, config });
    for (const field of ['author', 'credentialKey'])
      assert.equal((await updateJournal({ [field]: 'unexpected' })).status, 400);
    assert.equal((await updateJournal({ label: 'Progress update' })).status, 200);
    const secret = 'installed-fixture-token';
    const credential = await write('/api/extensions/task-notes/credential', 'PUT', { token: secret });
    assert.equal(credential.status, 200);
    assert.deepEqual(await credential.json(), { credential: true });
    assert.deepEqual(await (await get('/api/extensions/task-notes/smoke')).json(), {
      label: 'Progress update',
      ready: true,
      credential: true,
    });
    const bootstrap: BrowserBootstrap = await (await get('/api/bootstrap')).json();
    assert.doesNotMatch(JSON.stringify(bootstrap), new RegExp(secret));
    assert.equal(bootstrap.errors, undefined);
    const notes = bootstrap.ui.find(({ id }) => id === 'journal');
    assert.ok(notes);
    assert.deepEqual(bootstrap.settings.journal?.config, { label: 'Progress update', author: 'Alice' });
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
      timeline: import('@mini-harness/conversation-stream').RunHistoryEntry[];
    } = await (await get('/api/sessions/' + sessionId + '/history')).json();
    assert.deepEqual(
      conversation.timeline.flatMap((entry) =>
        entry.type === 'record' && entry.plugin === 'journal'
          ? [{ title: entry.title, content: entry.content }]
          : [],
      ),
      [{ title: 'Progress update', content: 'Installed plugin recorded progress' }],
    );

    const { id: scopedId } = await (await write('/api/sessions', 'POST', {})).json();
    const echo = { provider: 'example', id: 'echo' };
    const response = await runIn(scopedId, { message: 'Installed provider', model: echo });
    assert.match(response, /Echo: Installed provider/);
    await configure([{ id: 'context-fixture', disabled: false }]);
    assert.match(await runIn(scopedId, { message: 'Context probe', model: echo }), /Echo: Synthetic context/);
    await configure([{ id: 'context-fixture', disabled: true }]);
    assert.match(await runIn(scopedId, { message: 'Context probe', model: echo }), /Echo: Context probe/);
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
      await expect(page.getByText('Default one', { exact: true })).toBeVisible();
      await expect(page.getByText('Local two', { exact: true })).toBeVisible();
      await expect(page.getByText('Default two', { exact: true })).toHaveCount(0);
      const sharedButton = page.getByRole('button', { name: 'Shared fixture 0' });
      await expect(sharedButton).toBeVisible({ timeout: 15000 });
      await expect(sharedButton).toHaveCSS('color', 'rgb(1, 2, 3)');
      await sharedButton.click();
      await expect(page.getByRole('button', { name: 'Shared fixture 1' })).toBeVisible();
      const styles = () =>
        page
          .locator('link[data-shell-style]')
          .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
      const sharedStyles = await styles();
      const sharedOne = page.getByRole('button', { name: 'Shared fixture 1' });
      const toggle = (id: string, disabled: boolean) => configure([{ id, disabled }]);
      for (const id of ['shared-provider', 'greeting-route', 'shared-consumer']) {
        await toggle(id, true);
        await expect(sharedOne).toHaveCount(0);
        await toggle(id, false);
        await expect(sharedOne).toBeVisible({ timeout: 15000 });
        if (id === 'shared-provider') assert.deepEqual(await styles(), sharedStyles);
      }
      const replacement = page.getByRole('textbox', { name: 'Replacement message' });
      await expect(replacement).toBeVisible({ timeout: 15000 });
      const panelStyle = page.locator('link[href="' + panelStylesheet + '"]');
      await expect(panelStyle).toHaveCount(1);
      await replacement.fill(mathPrompt);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.locator('math mfrac')).toHaveText('12');
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.fonts].some((font) => font.family === 'KaTeX_Main' && font.status === 'loaded'),
          ),
        )
        .toBe(true);
      await replacement.fill('Keep this draft on unmount');
      const picker = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Attach files' }).click();
      await (
        await picker
      ).setFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Kept attachment'),
      });
      const attachment = page.getByRole('button', { name: 'Remove notes.txt' });
      await expect(attachment).toBeVisible();
      await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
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
      await configure([
        { id: 'skills', disabled: true },
        { id: 'external-skills', disabled: false },
      ]);
      const [workspace] = await (await get('/api/workspaces')).json();
      const listSkills = async () =>
        (await (await get('/api/workspaces/' + workspace.id + '/skills')).json()).map(
          (s: { name: string }) => s.name,
        );
      assert.deepEqual(await listSkills(), ['external-skill']);
      await nativeComposer.fill('/');
      await page.getByRole('button', { name: 'Choose skill', exact: true }).click();
      await expect(page.getByRole('option', { name: /Installed Skills provider/ })).toBeVisible();
      await nativeComposer.fill('');
      await configure([
        { id: 'external-skills', disabled: true },
        { id: 'skills', disabled: false },
      ]);
      assert.ok(!(await listSkills()).includes('external-skill'));
      await expect(panelStyle).toHaveCount(0);
      assert.equal((await get(panel.browser)).status, 404);
      await configure([{ id: 'browser-panel', disabled: false }]);
      await expect(replacement).toBeVisible({ timeout: 15000 });
      await expect(panelStyle).toHaveCount(1);
      assert.equal((await get(panel.browser)).status, 200);
      for (const [id, disabled] of [
        ['files-web', true],
        ['alternate-files', false],
        ['alternate-files', true],
        ['files-web', false],
      ] as const) {
        await toggle(id, disabled);
        if (disabled) await expect(sharedOne).toHaveCount(0);
        else await expect(sharedOne).toBeVisible();
      }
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
      await expect(
        page.getByRole('paragraph').filter({ hasText: /^Installed independent frontend$/ }),
      ).toBeVisible();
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
  await writeFile(profileFile, stringify(fixturePatches));
  await cli('web', 'plugin', 'remove', ...plugins.map(({ name }) => name));
  const afterRemoval = await readJsonFile(join(profileDirectory, 'package.json'));
  assert.deepEqual(afterRemoval.miniHarness.inspect, web.miniHarness.inspect);
  await inspect('web', true);
  for (const { name } of plugins) {
    assert.ok(!afterRemoval.dependencies?.[name]);
    await assert.rejects(access(join(profileDirectory, 'node_modules', name)));
  }
  console.log('The four installed examples passed local plugin checks');
}

async function checkDocumentation(directory: string, cwd: string, version: string) {
  const script = join(directory, 'documentation.mjs');
  await writeFile(
    script,
    `
    import assert from 'node:assert/strict';
    import { selectTool, withTestContext } from '@catyugu/mini-harness/test-support';
    import { runTool } from '@catyugu/mini-harness/tool-invocation';
    import registry from '@catyugu/mini-harness/tool-registry';
    import * as documentation from '@catyugu/mini-harness/documentation';

    await withTestContext([registry, documentation], async ctx => {
      const tool = selectTool(ctx.harnessTools.list(), 'documentation');
      const responses = [];
      async function lookup(path) {
        const { state, content } = await runTool(tool, 'lookup', path ? { path } : {});
        assert.equal(state, 'finished', path + ': ' + content[0].text);
        responses.push(content[0].text);
        return content[0].text;
      }
      const root = await lookup('');
      assert.ok(root.includes('@catyugu/mini-harness@' + process.argv[2]));
      const cookbook = [
        'creating-a-plugin', 'adding-a-tool', 'adding-a-settings-page',
        'adding-a-ui-component', 'adding-a-model-provider', 'replacing-a-provider',
      ];
      const contracts = [
        ['zh/README', 'zh/guides'],
        ['en/SECURITY', 'en/packages/skills'],
        ['zh/cookbook/adding-a-tool', 'zh/examples/greeting-service'],
        ['en/examples/greeting-service', 'src/tool.ts'],
        ['en/examples/greeting-service/src/tool.ts', 'scoped_greeting'],
        ['zh/services/harnessTools', 'zh/modules/tools/ToolPort'],
        ['zh/modules/tools', '@catyugu/mini-harness/tools'],
        ['zh/modules/tools/ToolPort', 'register(tool:', 'requests cancellation'],
        ['en/modules/tools/ToolDefinition', 'en/modules/llm/ToolSchema', 'en/modules/tools/ToolContext'],
        ['en/events', 'en/events/harness/ready'],
        ['en/events/harness/ready', 'types → default'],
        ['en/slots', 'en/slots/sidebar.actions'],
        ['en/slots/sidebar.actions', 'types → browser'],
        ['en/slots/app.root', 'app.root'],
        ['en/factories/files.tree', 'occurrence', 'accessory', 'DirectoryProps'],
        ['en/modules/settings/client', 'en/slots/settings.plugin'],
        ['en/slots/settings.plugin', 'Browser slot'],
        ['en/modules/ui-layout', 'types → browser'],
        ['en/modules/profile/bootProfile', 'function bootProfile('],
        ['en/modules/documentation', 'Plugin activation entry'],
      ];
      for (const lang of ['en', 'zh']) {
        for (const key of cookbook) assert.ok(root.includes(lang + '/cookbook/' + key), key);
        contracts.push(
          [lang + '/cookbook/adding-a-model-provider', lang + '/modules/llm/ModelSource'],
          [lang + '/cookbook/adding-a-settings-page',
            ...['examples/task-notes/src/shared.ts', 'examples/task-notes/src/plugin.ts', 'modules/config-schema/defineConfig'].map(path => lang + '/' + path)],
        );
        assert.match(await lookup(lang + '/modules/config-schema/defineConfig'), /x-public.*x-editable/);
      }
      for (const [path, ...links] of contracts) {
        const text = await lookup(path);
        for (const link of links) assert.ok(text.includes(link), path + ' lacks ' + link);
        if (path === 'en/slots') assert.ok(!text.includes('slots/accessory'));
      }
      process.stdout.write(JSON.stringify(responses));
    });
  `,
  );
  const { stdout } = await execFile(process.execPath, [script, version], { cwd, timeout: 30000 });
  return stdout;
}

async function checkPackage() {
  const withExamples = process.argv.includes('--examples');
  const work = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'mini-harness-pack-'));
  const mock = await createMockProvider(
    withExamples
      ? ({ messages }) => {
          const prompt = messages.at(-1)?.content;
          if (prompt === 'Pack smoke test')
            return { tool: 'save_task_note', args: { note: 'Installed plugin recorded progress' } };
          if (prompt === mathPrompt) return String.raw`The fraction is $\frac{1}{2}$.`;
          return 'Mock response';
        }
      : undefined,
  );
  const installed = join(work, 'install');
  let fixtureRoot: string | undefined;
  try {
    const { name, filename, files: normalFiles } = await packInto(resolve('dist'), work);
    const manifestEntries = (await readJsonFile(resolve('dist/package.json'))).exports;
    const inventory = new Set(normalFiles.map(({ path }) => path));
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
      ...['react', 'react-dom', 'scheduler', 'katex', 'marked'].map(
        (pkg) => 'browser-licenses/' + pkg + '.LICENSE',
      ),
      'browser-licenses/KaTeX-fonts.OFL',
      'packages/process/native-process/src/windows-runner.js',
      'packages/process/native-process/THIRD_PARTY_NOTICES.md',
      ...['cordis', 'cordis-loader', 'cordis-include', 'cosmokit'].flatMap((pkg) => {
        const entry: string = manifestEntries['./' + pkg].default;
        assert.ok(entry.startsWith(`./vendor/${pkg}/src/`), entry);
        return [`vendor/${pkg}/LICENSE`, entry.slice(2)];
      }),
    ])
      assert.ok(inventory.has(path), 'Missing packaged file: ' + path);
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
          !/^((?:dist|scripts|test)\/|(?:docs|examples)\/.*\.js$)/.test(path) &&
          !/^(?:packages|vendor)\/.+\/(?:package\.json|[^/]+\.tsx)$/.test(path) &&
          !/\/tests\//.test(path) &&
          !/\.(?:test|spec)\.js$/.test(path),
      ),
      'Published package must exclude private manifests and test artifacts',
    );
    const entryCounts: Record<string, number> = {};
    for (const [key, entry] of Object.entries<string | Record<string, string>>(manifestEntries)) {
      const kind = key.includes('*')
        ? 'pattern'
        : typeof entry === 'string'
          ? 'resource'
          : Object.keys(entry).join('/');
      entryCounts[kind] = (entryCounts[kind] ?? 0) + 1;
      if (typeof entry !== 'string') {
        for (const file of Object.values(entry)) assert.ok(inventory.has(file.slice(2)), key);
      } else if (key !== './profiles/*') {
        const path = entry.slice(2);
        assert.ok(inventory.has(path) || normalFiles.some((file) => file.path.startsWith(path + '/')), key);
      }
    }
    console.log('Published exports:', JSON.stringify(entryCounts));
    assert.ok(inventory.has('docs/reference/index.json'));
    assert.ok(normalFiles.every(({ path }) => !path.endsWith('.i18n.yaml')));
    const { modules, documents } = await readJsonFile('dist/docs/reference/index.json');
    assert.deepEqual(
      Object.keys(modules),
      Object.keys(manifestEntries).map((entry) => entry.slice(2)),
    );
    for (const path of Object.keys(documents)) assert.ok(inventory.has(path), 'Unpublished: ' + path);
    for (const path of inventory) {
      if (!path.endsWith('.md') || path.startsWith('vendor/') || path.endsWith('THIRD_PARTY_NOTICES.md'))
        continue;
      assert.ok(Object.hasOwn(documents, path), 'Unindexed: ' + path);
      assert.ok(
        inventory.has(path.replace(/(?:\.zh)?\.md$/, path.endsWith('.zh.md') ? '.md' : '.zh.md')),
        path,
      );
    }
    console.log(
      'Published guide pairs:',
      Object.keys(documents).filter((file) => file.endsWith('.zh.md')).length,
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
        navigation: (await stat('dist/docs/reference/index.json')).size,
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
    const relocate = (path: string) =>
      path.replace(
        /^(\.\/|!)?(packages|vendor|types|browser)(?=\/)/,
        (_, prefix: string | undefined, root: keyof typeof roots) => (prefix ?? '') + roots[root],
      );

    for (const [from, to] of Object.entries(roots)) await rename(join(relocated, from), join(relocated, to));
    const relocatedManifestPath = join(relocated, 'package.json');
    const relocatedManifest = await readJsonFile(relocatedManifestPath);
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
    const { files } = await packInto(relocated, relocatedPack);
    assert.deepEqual(
      files.map(({ path }) => path).sort(),
      normalFiles.map(({ path }) => relocate(path)).sort(),
    );
    await mkdir(installed);
    const tarball = 'file:../relocated-pack/' + filename;
    const { version: nodeTypes } = await readJsonFile(resolve('node_modules/@types/node/package.json'));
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
    async function install(directory: string, manifest: object) {
      await writeFile(join(directory, 'package.json'), JSON.stringify(manifest));
      await installDependencies(directory, '--include=dev');
    }
    const ordinary = join(work, 'ordinary');
    await mkdir(ordinary);
    console.log('Installing ordinary and relocated archives outside the repository');
    await install(ordinary, {
      private: true,
      dependencies: { [name]: 'file:../' + filename },
      overrides: fixture.overrides,
    });
    await install(installed, fixture);
    const published = join(installed, 'node_modules', name);
    const { root, paths } = createFixturePaths(mock.url, published);
    fixtureRoot = root;
    const cliWithHome = launcher(installed);
    const cli = (...args: string[]) => cliWithHome(paths.home, ...args);
    const manifest = await readJsonFile(join(published, 'package.json'));
    const decoy = join(work, 'other', 'node_modules', name);
    await mkdir(decoy, { recursive: true });
    await writeFile(join(decoy, 'package.json'), JSON.stringify({ name, version: '0.0.0-wrong' }));
    const cwd = join(work, 'other');
    const index = 'docs/reference/index.json';
    assert.equal(
      await readFile(join(ordinary, 'node_modules', name, index), 'utf8'),
      await readFile(join(published, index), 'utf8'),
    );
    assert.equal(
      await checkDocumentation(ordinary, cwd, manifest.version),
      await checkDocumentation(installed, cwd, manifest.version),
    );
    console.log('Documentation matched across ordinary and relocated installations');
    assert.ok(
      manifest.dependencies['@lydell/node-pty'],
      'The installed package must require its PTY backend',
    );
    for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies'])
      assert.doesNotMatch(JSON.stringify(manifest[section] ?? {}), /@mini-harness\/|workspace:\*/);
    assert.deepEqual(manifest.exports, relocatedManifest.exports);
    assert.equal(manifest.exports['./profiles/*'], './profiles/*');
    assert.equal(manifest.bin['mini-harness'], './bin/mini-harness.js');
    assert.equal(manifest.private, undefined);
    for (const tool of ['vite', 'typescript']) assert.equal(manifest.dependencies[tool], undefined);
    for (const directory of ['devDependencies', 'scripts', 'packageManager']) {
      assert.equal(manifest[directory], undefined, 'Published manifest includes ' + directory);
    }
    for (const { path } of files.filter(({ path }) => /\.(?:js|d\.ts)$/.test(path))) {
      const emitted = await readFile(join(published, path), 'utf8');
      const source = ts.createSourceFile(path, emitted, ts.ScriptTarget.Latest, true);
      const references = path.startsWith(roots.types + '/packages/')
        ? firstPartyReferences(source)
        : moduleReferences(source);
      for (const literal of references)
        assert.ok(
          !literal.text.startsWith('@mini-harness/'),
          path + ' depends on a private workspace: ' + literal.text,
        );
    }
    for (const [file, source] of Object.entries({
      'settings-slot.mts': `import { settingsSection } from '${name}/settings/client'; export default { name: settingsSection, id: 'example' };`,
      'plugin-types.mts': `
      import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
      import type { ServiceLookup } from '@catyugu/mini-harness/tools';
      import type { FunctionComponent } from 'react';
      import type { SlotComponentPropsOf } from '@catyugu/mini-harness/ui-slots';
      import { DEFAULT_PAGE_KEY } from '@catyugu/mini-harness/ui-layout';

      declare module '@catyugu/mini-harness/cordis' {
        interface Context { example: { greet(name: string): string } }
      }
      declare module '@catyugu/mini-harness/ui-slots' {
        interface SlotMap { 'example.panel': { kind: 'single'; scope: 'root' } }
      }
      declare const ctx: Context;
      declare const get: ServiceLookup;
      get('example')?.greet('world');
      // @ts-expect-error A factory cannot address an undeclared service.
      get('misspelledExample');
      // @ts-expect-error A factory receives a lookup, not the caller Context.
      get.example;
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
        name: 'main', key: DEFAULT_PAGE_KEY,
        children: { 'example.panel': { kind: 'single', scope: 'root' } },
      }, function ExamplePage({ renderSlot }) {
        return renderSlot('example.panel', {});
      }));
      ctx.miniSlots.inject('example.panel', () =>
        ctx.miniSlots.register({ name: 'example.panel' }, View));
      // @ts-expect-error The contribution must be a React component.
      ctx.miniSlots.register({ name: 'sidebar.primary', id: 'example' }, 'example');
    `,
    })) {
      await writeFile(join(installed, file), source);
      await compileFixture(installed, [file], ['--noEmit', '--customConditions', 'browser']);
    }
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
        import provider from '@catyugu/mini-harness/native-process';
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

    const installation = {
      work,
      installed,
      name,
      published,
      version: manifest.version,
      tarball: join(relocatedPack, filename),
      paths,
      cli,
    };
    if (withExamples) {
      // A loaded native module (the installed filesystem lease backend) stays mapped
      // until process exit on Windows. Close that process before deleting the install.
      const { stdout } = await execFile(process.execPath, [
        process.argv[1]!,
        '--installed-examples',
        JSON.stringify(installation),
      ]);
      process.stdout.write(stdout);
    } else await checkWeb(installation);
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

if (process.argv[2] === '--installed-examples') {
  const pkg: Omit<InstalledPackage, 'cli'> = JSON.parse(process.argv[3]!);
  await checkExamples({ ...pkg, cli: launcher(pkg.installed).bind(null, pkg.paths.home) });
} else await checkPackage();
