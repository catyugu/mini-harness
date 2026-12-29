import { createTestHome, sendRun, selectTool, waitUntil } from '@mini-harness/test-support';
import { Context } from '@mini-harness/cordis';

import { EntryTree } from '@mini-harness/cordis-loader';
import include from '@mini-harness/cordis-include';
import { runTool } from '@mini-harness/tool-invocation';
import type { NativeMessage } from '@mini-harness/llm';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { writeAtomic, writeJson } from '@mini-harness/file-io';
import { getPaths, ensurePaths } from '@mini-harness/environment';
import { initializeProfile, ensureProfile, bootProfile } from '../src/index.ts';

const launch = { interactive: false as const, shutdown() {} };

function inspector(ctx: Context, resourceId: string) {
  const tool = selectTool(ctx.harnessTools.list(resourceId), 'inspect');
  return async (path: string, expected = 'finished') => {
    const {
      state,
      content: [part],
    } = await runTool(tool, 'query', path ? { path } : {});
    assert.ok(part?.type === 'text');
    assert.equal(state, expected, path + ': ' + part.text);
    return part.text;
  };
}

test('Web runs with management disabled and persists edits to the sole user layer', async (t) => {
  const { paths, close: closeHome } = await createTestHome(({ messages }) => {
    const last = messages.at(-1);
    if (last?.content === 'Inspect locale settings')
      return { tool: 'inspect', args: { path: 'plugins/locale/config' } };
    return last?.role === 'tool' ? last.content : 'Mock response';
  });
  t.after(closeHome);
  const file = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const supplied = parse(readFileSync(file, 'utf8'));
  supplied.push({ id: 'plugins', disabled: true });
  writeJson(file, supplied);
  const app = await bootProfile('web', paths, launch);
  try {
    const { harnessLoader: loader, harnessProfile: profile } = app.ctx;
    assert.equal(loader.get('plugins')?.fiber, undefined);
    assert.ok(app.ctx.get('harnessWeb'));
    const beforeInvalid = readFileSync(file, 'utf8');
    await assert.rejects(
      profile.update([{ id: 'core:transport', disabled: true }]),
      /Required service harnessWeb is unavailable/,
    );
    assert.equal(readFileSync(file, 'utf8'), beforeInvalid);
    await assert.rejects(profile.update([{ id: 'agent', disabled: true }]), /Required service harnessAgent/);
    assert.equal(readFileSync(file, 'utf8'), beforeInvalid);
    await assert.rejects(
      profile.update([{ id: 'layout', inject: ['missing'] }]),
      /Web entry requires a module and data configuration/,
    );
    assert.equal(readFileSync(file, 'utf8'), beforeInvalid);
    const web = app.ctx.harnessWeb;
    const base = 'http://127.0.0.1:' + (await web.listen(0));
    const readBootstrap = async (): Promise<
      import('@mini-harness/browser-profile/shared').BrowserBootstrap
    > => (await fetch(base + '/api/bootstrap', { headers: { Authorization: 'Bearer ' + web.token } })).json();
    assert.ok((await readBootstrap()).ui.some(({ id }) => id === 'ui-files'));
    assert.equal(loader.get('layout'), undefined);
    assert.ok((await readBootstrap()).ui.some(({ id }) => id === 'layout'));

    const accepted = await readBootstrap();
    const acceptedConfig = profile.configuration('layout');
    const errors = () => app.ctx.logger.buffer.filter(({ type }) => type === 'error').length;
    const before = errors();
    writeAtomic(file, 'invalid: [\n');
    await waitUntil(errors, (count) => count > before);
    const rejected = await readBootstrap();
    assert.deepEqual(rejected.ui, accepted.ui);
    assert.deepEqual(rejected.settings, accepted.settings);
    assert.deepEqual(profile.configuration('layout'), acceptedConfig);
    assert.equal(readFileSync(file, 'utf8'), 'invalid: [\n');
    writeAtomic(file, beforeInvalid);

    await profile.update([
      { id: 'layout', disabled: true },
      { id: 'file-preview', disabled: true },
    ]);
    assert.ok(!(await readBootstrap()).ui.some(({ id }) => id === 'layout'));
    const saved = parse(readFileSync(file, 'utf8'));
    assert.deepEqual(
      saved
        .flatMap((row: { id?: string; insert?: { id: string }[] }) => row.insert ?? [row])
        .map(({ id }: { id: string }) => id),
      ['conversation-title', 'pi', 'recent-model', 'plugins', 'layout', 'file-preview'],
    );

    const docs = () => app.ctx.harnessTools.list().filter(({ name }) => name === 'documentation');
    assert.equal(docs().length, 1);
    const { ctx } = app;
    const parent = await ctx.harnessSessions.create();
    const child = await ctx.harnessSessions.create({ ownerId: parent.id });
    const inspectSession = () =>
      inspector(ctx.harnessProfileScopes.context(`session:${parent.id}`), parent.id);
    const inspect = inspectSession();
    assert.match(await inspect('plugins/ui-files'), /browser · unobserved[\s\S]+another runtime/);
    assert.match(await inspect('plugins/locale'), /\npackages\/@catyugu\/mini-harness$/);
    assert.match(await inspect('plugins/plugins'), /disabled/);
    assert.match(await inspect('plugins/core%3Atasks'), /active/);
    assert.match(await inspect('plugins/attachment-input'), /active/);
    const release = (await inspect('runtime')).split('\n', 1)[0];
    const uploadAddress = 'packages/release/' + release + '/export/file-upload/types';
    const installedUpload = await inspect(uploadAddress);
    assert.match(installedUpload, /export.*receive/);
    await profile.update([{ id: 'attachment-input', disabled: true }]);
    assert.match(await inspect('plugins/attachment-input'), /disabled/);
    assert.equal(await inspect(uploadAddress), installedUpload);
    assert.ok(!(await readBootstrap()).ui.some(({ id }) => id === 'attachment-input'));
    const uploadEntry = 'upload-fixture';
    await profile.update([{ insert: [{ id: uploadEntry, name: '@catyugu/mini-harness/attachment-input' }] }]);
    assert.match(await inspect('plugins/' + uploadEntry), /active/);
    await profile.remove([uploadEntry]);
    await inspect('plugins/' + uploadEntry, 'error');
    assert.equal(await inspect(uploadAddress), installedUpload);
    ctx.harnessConversationPermissions.set(child.id, 'readOnly');
    assert.match(await sendRun(ctx, child.id, 'Inspect locale settings'), /"enum":\["en","zh"\]/);
    await profile.update([{ id: 'inspect', disabled: true }]);
    assert.equal(docs().length, 1);
    await assert.rejects(inspect('runtime'), /no longer available/);
    await profile.update([{ id: 'inspect', disabled: false }]);
    const [tool] = docs();
    assert.ok(tool);
    const lookup = (path: string) => runTool(tool, 'reference', { path });
    for (const path of [
      '../package.json',
      '/etc/hosts',
      'C:\\Users\\a',
      '\\\\host\\x',
      'zh/..\\x',
      'zh/.credentials.yaml',
      'en/packages/tools/src/registry.ts',
    ])
      assert.equal((await lookup(path)).state, 'error', path);
    const read = async (path: string) => {
      const { content, state } = await lookup(path);
      assert.equal(state, 'finished');
      const [block] = content;
      assert.ok(block?.type === 'text');
      return block.text;
    };
    assert.match(await read('en/cookbook/adding-a-tool'), /en\/examples\/greeting-service/);
    assert.match(await read('zh/cookbook/adding-a-tool'), /zh\/examples\/greeting-service/);
    await profile.update([
      { id: 'locale', disabled: true, config: { preference: 'en' } },
      {
        insert: [{ id: 'language', name: '@catyugu/mini-harness/locale', config: { preference: 'zh' } }],
      },
    ]);
    assert.equal(await read('cookbook/adding-a-tool'), await read('zh/cookbook/adding-a-tool'));
    assert.match(await read('en/cookbook/adding-a-tool'), /en\/examples\/greeting-service/);
    await profile.update([{ id: 'language', disabled: true }]);
    assert.match(await read('cookbook/adding-a-tool'), /^English: en\//);
    await profile.update([{ id: 'language', disabled: false }]);
    assert.equal(await read('cookbook/adding-a-tool'), await read('zh/cookbook/adding-a-tool'));
    const source = readFileSync('dist/docs/profiles.md', 'utf8');
    let part = await read('en/profiles');
    let whole = '';
    let page = 1;
    for (;;) {
      const next = /\n\nNext: (\S+)$/.exec(part);
      if (!next) break;
      assert.equal(next[1], 'en/profiles#' + ++page);
      whole += part.slice(0, next.index);
      part = await read(next[1]!);
    }
    assert.equal((whole + part).split(source).length, 2);
    assert.equal((await lookup('en/profiles#' + (page + 1))).state, 'error');
    await profile.update([{ id: 'documentation', disabled: true }]);
    assert.equal(docs().length, 0);
    assert.match(await inspectSession()('plugins/documentation'), /disabled/);
    assert.equal(tool.binding.available(), false);
    await profile.update([{ id: 'documentation', disabled: false }]);
    assert.equal(docs().length, 1);
  } finally {
    await app.close();
  }
  const reopened = await bootProfile('web', paths, launch);
  try {
    assert.equal(reopened.ctx.harnessLoader.get('file-preview')?.fiber, undefined);
    const session = await reopened.ctx.harnessSessions.create();
    assert.equal(await sendRun(reopened.ctx, session.id, 'Profile after restart'), 'Mock response');
  } finally {
    await reopened.close();
  }
});

test('bundle and home patches use declaration paths while CLI overrides stay temporary', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  ensurePaths(paths);
  const directory = initializeProfile('custom', paths, ['profile-bundle/patch']);
  const file = join(directory, 'cordis.patch.yml');
  const bundle = join(directory, 'node_modules', 'profile-bundle');
  const fragment = join(bundle, 'provider.patch.yml');
  writeJson(join(bundle, 'package.json'), {
    name: 'profile-bundle',
    version: '1.0.0',
    type: 'module',
    exports: { './consumer': './consumer.js', './patch': './provider.patch.yml' },
  });
  writeAtomic(
    join(bundle, 'provider.mjs'),
    `
    import { Context } from '@catyugu/mini-harness/cordis';
    export default function(ctx, config) {
      if (!(ctx instanceof Context)) throw new Error('Duplicated Cordis runtime');
      ctx.provide('profileValue', config.value ?? 'default');
    }
  `,
  );
  // The bundle owns a different version of a plugin than the selected Profile.
  const dependency = 'profile-dependency';
  for (const [environment, value] of [
    [directory, 'profile'],
    [bundle, 'bundle'],
  ] as const) {
    const slot = join(environment, 'node_modules', dependency);
    const installed = value === 'bundle' ? slot : join(root, 'linked-dependency');
    writeJson(join(installed, 'package.json'), {
      name: dependency,
      version: value === 'profile' ? '1.0.0' : '2.0.0',
      type: 'module',
      exports: './index.cjs',
    });
    writeAtomic(
      join(installed, 'index.cjs'),
      `const { Context } = require('@catyugu/mini-harness/cordis');
       exports.apply = (ctx, config) => {
         if (!(ctx instanceof Context)) throw new Error('Duplicated Cordis runtime');
         ctx.provide(config.service, '${value}');
       }`,
    );
    if (installed !== slot) symlinkSync(installed, slot, 'junction');
  }
  const disabledTrace = join(root, 'disabled.log');
  writeAtomic(
    join(bundle, 'disabled.mjs'),
    `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(disabledTrace)}, 'imported'); export default () => {};`,
  );
  writeAtomic(
    join(bundle, 'consumer.js'),
    `
    export const inject = ['profileValue'];
    export function apply(ctx, config) { ctx.provide('profileResult', ctx.profileValue + config.suffix); }
  `,
  );
  writeAtomic(
    join(bundle, 'pending.mjs'),
    "export const inject = ['missingService']; export function apply() {}",
  );
  writeJson(fragment, [
    {
      insert: [
        { id: 'tools', name: '@catyugu/mini-harness/tool-registry' },
        { id: 'inspect', name: '@catyugu/mini-harness/inspect' },
        { id: 'pending', name: './pending.mjs' },
        { id: 'consumer', name: 'profile-bundle/consumer', config: { suffix: '!' } },
        { id: 'provider', name: './provider.mjs', config: { value: 'base', inheritedOnly: true } },
        { id: 'disabled', name: './disabled.mjs', disabled: true },
        { id: 'other-runtime', name: './disabled.mjs', runtime: 'separate-runtime' },
        { id: 'bundle-dependency', name: dependency, config: { service: 'bundleDependency' } },
        {
          id: 'group',
          name: 'cordis:group',
          group: true,
          isolate: { profileValue: true, profileResult: true },
          config: [
            { id: 'group-provider', name: './provider.mjs', config: { value: 'group', inheritedOnly: true } },
            { id: 'later', name: 'cordis:group', config: [{ id: 'promoted', name: './pending.mjs' }] },
            {
              id: 'nested',
              name: 'cordis:group',
              group: true,
              config: [{ id: 'nested-consumer', name: 'profile-bundle/consumer', config: { suffix: '.' } }],
            },
          ],
        },
      ],
    },
  ]);
  writeAtomic(file, '# user declarations\n- id: provider\n  config: { value: user }\n');
  writeJson(join(paths.home, 'cordis.patch.yml'), [
    { id: 'provider', config: { value: 'home' } },
    { id: 'later', group: true },
    { insert: [{ id: 'home-dependency', name: dependency, config: { service: 'homeDependency' } }] },
  ]);
  const extra = join(root, 'extra.yml');
  writeJson(extra, [
    { id: 'provider', config: { value: 'temporary' } },
    { id: 'later', insert: [{ id: 'added', name: './unused.mjs', disabled: true }] },
    { id: 'later', group: false },
    { id: 'later', group: true },
    { insert: [{ id: 'overlay-dependency', name: dependency, config: { service: 'overlayDependency' } }] },
  ]);
  const alternate = new Context();
  const selected: string[] = [];
  const alternateLoader = new EntryTree(alternate, ({ id }) => ({
    plugin:
      id === '@profile'
        ? include
        : {
            apply() {
              selected.push(id);
            },
          },
  }));
  alternate.provide('harnessLoader', alternateLoader);
  t.after(() => alternateLoader.close());
  assert.deepEqual(
    await alternateLoader.update([
      {
        id: '@profile',
        name: '@catyugu/mini-harness/cordis-include',
        config: { file, patches: [extra], runtime: 'separate-runtime', defaultRuntime: 'host' },
      },
    ]),
    new Map(),
  );
  assert.deepEqual(selected, ['other-runtime']);
  const manifest = join(directory, 'package.json');
  const metadata = JSON.parse(readFileSync(manifest, 'utf8'));
  assert.deepEqual(metadata.dependencies, {});
  const boot = () => bootProfile('custom', paths, { ...launch, patches: [extra] });
  const original = readFileSync(file, 'utf8');
  for (const id of ['absent', 'disabled', 'pending']) {
    metadata.miniHarness.profile.requires = { services: ['profileValue'], entries: [id] };
    writeJson(manifest, metadata);
    await assert.rejects(boot(), new RegExp('Required plugin ' + id + ' is inactive'));
    assert.equal(readFileSync(file, 'utf8'), original);
  }
  metadata.miniHarness.profile.requires = { services: ['profileValue'], entries: ['consumer'] };
  writeJson(manifest, metadata);
  writeAtomic(
    join(directory, 'replacement.mjs'),
    "export function apply(ctx) { ctx.provide('profileValue', 'replacement'); }",
  );
  const untouched = readFileSync(manifest, 'utf8');
  ensureProfile('custom', paths);
  const app = await boot();
  try {
    assert.equal(readFileSync(manifest, 'utf8'), untouched);
    assert.ok(!existsSync(join(paths.home, 'node_modules')));
    assert.equal(app.ctx.get('profileResult'), 'temporary!');
    assert.equal(app.ctx.get('bundleDependency'), 'bundle');
    assert.equal(app.ctx.get('homeDependency'), 'profile');
    assert.equal(app.ctx.get('overlayDependency'), 'profile');
    const loader = app.ctx.harnessLoader;
    assert.equal(loader.get('group/later/promoted')?.options.moduleParent, fragment);
    assert.equal(loader.get('group/later/added')?.options.moduleParent, extra);
    assert.equal(loader.get('home-dependency')?.options.moduleParent, file);
    assert.equal(loader.get('overlay-dependency')?.options.moduleParent, file);
    const nested = () => loader.get('group/nested')?.fiber?.ctx.get('profileResult');
    assert.equal(nested(), 'group.');
    app.ctx.provide('harnessToolPolicy', () => true);
    const inspect = inspector(app.ctx, 'fixture');
    assert.match(await inspect('packages'), /entry:bundle-dependency\/profile-dependency@2\.0\.0/);
    assert.match(await inspect('plugins/group%2Fnested%2Fnested-consumer'), /active/);
    assert.match(await inspect('plugins/disabled'), /disabled/);
    assert.equal(existsSync(disabledTrace), false);
    assert.equal(loader.get('other-runtime'), undefined);
    assert.equal(loader.get('pending')?.active, false);
    const profile = app.ctx.harnessProfile;
    await assert.rejects(
      profile.update([{ id: 'provider', config: { value: 'ignored' } }]),
      /Higher patch overrides plugin/,
    );
    await assert.rejects(
      profile.update([{ id: 'provider', config: { value: 'user' } }]),
      /Higher patch overrides plugin/,
    );
    await profile.update([{ id: 'consumer', config: { suffix: '?' } }]);
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    const beforeSwap = readFileSync(file, 'utf8');
    await assert.rejects(
      profile.update([{ id: 'consumer', disabled: true }]),
      /Required plugin consumer is inactive/,
    );
    assert.equal(readFileSync(file, 'utf8'), beforeSwap);
    await assert.rejects(
      profile.update([{ id: 'provider', disabled: true }]),
      /Required service profileValue/,
    );
    assert.equal(readFileSync(file, 'utf8'), beforeSwap);
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    await profile.update([
      { id: 'provider', disabled: true },
      { insert: [{ id: 'replacement-provider', name: './replacement.mjs' }] },
    ]);
    assert.equal(app.ctx.get('profileResult'), 'replacement?');
    assert.match(await inspect('plugins/provider'), /disabled/);
    assert.match(await inspect('plugins/replacement-provider'), /active/);
    const swapped = readFileSync(file, 'utf8');
    assert.match(swapped, /replacement-provider/);
    await assert.rejects(profile.update([{ id: 'provider', disabled: false }]));
    assert.equal(readFileSync(file, 'utf8'), swapped);
    assert.equal(app.ctx.get('profileResult'), 'replacement?');
    await profile.update([
      { id: 'provider', disabled: false },
      { id: 'replacement-provider', disabled: true },
    ]);
    await profile.remove(['replacement-provider']);
    await inspect('plugins/replacement-provider', 'error');
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    await profile.update([{ id: 'group-provider', config: { value: 'changed' } }]);
    assert.equal(nested(), 'changed.');
    await profile.update([{ id: 'group-provider', config: {} }]);
    assert.equal(nested(), 'default.');
    await profile.editConfig('group-provider', (current) => ({ ...current, note: 'edited' }));
    const groupConfig = () =>
      profile.settings.plugins
        .find(({ id }) => id === 'group')
        ?.config.find(({ id }: { id: string }) => id === 'group-provider')?.config;
    assert.deepEqual(groupConfig(), { note: 'edited' });
    await profile.update([{ insert: [{ id: 'local-only', name: 'cordis:group', group: true, config: [] }] }]);
    await profile.remove(['local-only']);
    assert.equal(
      profile.settings.plugins.some(({ id }) => id === 'local-only'),
      false,
    );
    assert.equal(nested(), 'default.');
    assert.equal(app.ctx.get('profileResult'), 'temporary?');
    await profile.update([{ id: 'group', disabled: true }]);
    assert.equal(loader.get('group/nested/nested-consumer'), undefined);
    assert.equal(nested(), undefined);
    const declaration = readFileSync(file, 'utf8');
    assert.match(declaration, /# user declarations/);
    assert.doesNotMatch(declaration, /temporary/);

    const home = join(paths.home, 'cordis.patch.yml');
    const homeSource = readFileSync(home, 'utf8');
    const bundleSource = readFileSync(fragment, 'utf8');
    const result = () => app.ctx.get('profileResult');
    const update = async (write: () => void, read: () => unknown, expected: unknown) => {
      write();
      await waitUntil(read, (value) => value === expected);
    };
    await update(
      () => writeJson(extra, [{ id: 'provider', config: { value: 'overlay-live' } }]),
      result,
      'overlay-live?',
    );
    await update(() => writeJson(extra, []), result, 'home?');
    await update(() => rmSync(home), result, 'user?');
    await update(() => writeAtomic(home, homeSource), result, 'home?');
    await update(
      () =>
        writeJson(fragment, [
          ...parse(bundleSource),
          { insert: [{ id: 'live-bundle', name: dependency, config: { service: 'liveBundle' } }] },
        ]),
      () => app.ctx.get('liveBundle'),
      'bundle',
    );
    await update(
      () => writeAtomic(fragment, bundleSource),
      () => app.ctx.get('liveBundle'),
      undefined,
    );
  } finally {
    await app.close();
  }
  const reopened = await bootProfile('custom', paths, launch);
  try {
    assert.equal(reopened.ctx.get('profileResult'), 'home?');
    assert.deepEqual(
      reopened.ctx.harnessProfile.settings.plugins
        .find(({ id }) => id === 'group')
        ?.config.find(({ id }: { id: string }) => id === 'group-provider')?.config,
      { note: 'edited' },
    );
  } finally {
    await reopened.close();
  }
});

test('native patches replace group children, preserve expressions and serialize configuration edits', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-native-patch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  ensurePaths(paths);
  const directory = initializeProfile('native', paths);
  const file = join(directory, 'cordis.patch.yml');
  writeAtomic(
    join(directory, 'fixture.mjs'),
    `
    import { writeFileSync } from 'node:fs';
    export default function(ctx, config) {
      if (config.value === 'rejected') throw new Error('Rejected fixture configuration');
      if (config.external !== undefined) writeFileSync(${JSON.stringify(file)}, config.external);
      ctx.provide('patchValue', config.value);
    }
  `,
  );
  writeAtomic(
    file,
    `# User patch
- insert:
    - id: group
      name: cordis:group
      group: true
      config: []
    - name: ./fixture.mjs
      disabled: !!js "true"
- id: group
  insert:
    - id: child
      name: ./fixture.mjs
      config:
        value: !!js "'initial'"
- id: child
  name: ./fixture.mjs
  config:
    value: !!js "'asserted'" # Keep the expression
- id: child
  name: wrong-module
  config: { value: ignored }
`,
  );
  const app = await bootProfile('native', paths, launch);
  try {
    const { harnessProfile: profile, harnessLoader: loader } = app.ctx;
    const value = () => loader.get('group')?.fiber?.ctx.get('patchValue');
    assert.equal(value(), 'asserted');
    const anonymous = profile.settings.plugins.find((row) => row.id !== 'group')?.id;
    assert.ok(anonymous);
    assert.equal(loader.get(anonymous)?.fiber, undefined);
    await Promise.all([
      profile.editConfig('child', (config) => ({ ...config, first: 1 })),
      profile.editConfig('child', (config) => ({ ...config, second: 2 })),
    ]);
    const saved = readFileSync(file, 'utf8');
    assert.match(saved, /# User patch/);
    assert.match(saved, /!!js/);
    assert.match(saved, /# Keep the expression/);
    assert.match(saved, /first: 1/);
    assert.match(saved, /second: 2/);
    assert.equal(value(), 'asserted');
    await profile.update([
      {
        id: 'group',
        config: [{ id: 'replacement', name: './fixture.mjs', config: { value: 'replacement' } }],
      },
    ]);
    assert.equal(loader.get('group/child'), undefined);
    assert.equal(value(), 'replacement');
    assert.equal(loader.get('group/replacement')?.options.moduleParent, file);
    await profile.update([{ id: 'replacement', config: { value: 'updated' } }]);
    assert.equal(value(), 'updated');
    await profile.update([
      { id: 'group', config: [{ id: 'child', name: './fixture.mjs', config: { value: 'reintroduced' } }] },
    ]);
    await profile.update([{ id: 'child', name: './fixture.mjs', config: { value: 'edited' } }]);
    assert.equal(value(), 'edited');
    await profile.remove(['child']);
    assert.equal(loader.get('group/child'), undefined);
    assert.equal(value(), undefined);
    assert.ok(profile.settings.plugins.some(({ id }) => id === anonymous));

    const source = readFileSync(file, 'utf8');
    const livePatch = (value: string) =>
      source +
      '\n- id: group\n  insert:\n    - id: live\n      name: ./fixture.mjs\n      config: ' +
      JSON.stringify({ value }) +
      '\n';
    const groupSignal = loader.get('group')?.fiber?.signal;
    assert.ok(groupSignal);
    const waitForValue = (expected: unknown) => waitUntil(value, (current) => current === expected);
    const write = async (contents: string, expected: unknown) => {
      writeAtomic(file, contents);
      await waitForValue(expected);
    };
    const errors = () => app.ctx.logger.buffer.filter(({ type }) => type === 'error').length;

    writeFileSync(file, livePatch('inserted'));
    await waitForValue('inserted');
    await write(livePatch('updated'), 'updated');
    assert.equal(loader.get('group')?.fiber?.signal, groupSignal);

    for (const contents of ['invalid: [\n', livePatch('rejected')]) {
      const previous = errors();
      writeAtomic(file, contents);
      await waitUntil(errors, (count) => count > previous);
      await loader.idle();
    }
    assert.equal(value(), 'updated');
    await write(livePatch('recovered'), 'recovered');

    const external = livePatch('external');
    await assert.rejects(
      profile.update([{ id: 'live', config: { value: 'ui', external } }]),
      /Profile source changed/,
    );
    assert.equal(readFileSync(file, 'utf8'), external);
    await waitForValue('external');
    await profile.update([{ id: 'live', config: { value: 'saved' } }]);
    const acceptedSignal = loader.get('group/live')?.fiber?.signal;
    assert.ok(acceptedSignal);

    await write(livePatch('external') + '- id: live\n  disabled: true\n', undefined);
    assert.ok(acceptedSignal.aborted);
    writeAtomic(file, source);
    await waitUntil(
      () => loader.get('group/live'),
      (entry) => entry === undefined,
    );
  } finally {
    await app.close();
  }
});

test('YAML aliases are independent declarations when edited or removed', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-alias-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  ensurePaths(paths);
  const directory = initializeProfile('alias', paths);
  const file = join(directory, 'cordis.patch.yml');
  writeAtomic(join(directory, 'fixture.mjs'), 'export default () => {};');
  writeAtomic(
    file,
    `- insert:
    - id: original
      name: ./fixture.mjs
      config: &shared
        value: !!js "'initial'"
        untouched: 1
    - id: consumer
      name: ./fixture.mjs
      config: *shared
    - id: another
      name: ./fixture.mjs
      config: *shared
    - id: group
      name: cordis:group
      group: true
      config: &children
        - id: child
          name: ./fixture.mjs
          config: *shared
- id: group
  config: *children
`,
  );
  const app = await bootProfile('alias', paths, launch);
  try {
    const { harnessProfile: profile, harnessLoader: loader } = app.ctx;
    const config = (id: string) => loader.get(id)?.fiber?.effectiveConfig;
    await profile.editConfig('consumer', (raw) => ({ ...raw, untouched: 2 }));
    assert.deepEqual(config('consumer'), { value: 'initial', untouched: 2 });
    assert.deepEqual(config('original'), { value: 'initial', untouched: 1 });
    assert.ok(readFileSync(file, 'utf8').includes('config: *shared'));
    await profile.editConfig('original', (raw) => ({ ...raw, untouched: 3 }));
    assert.deepEqual(config('original'), { value: 'initial', untouched: 3 });
    assert.deepEqual(config('another'), { value: 'initial', untouched: 1 });
    await profile.editConfig('child', (raw) => ({ ...raw, untouched: 4 }));
    assert.deepEqual(config('group/child'), { value: 'initial', untouched: 4 });
    await profile.remove(['original', 'child']);
    assert.equal(loader.get('original'), undefined);
    assert.equal(loader.get('group/child'), undefined);
    assert.deepEqual(config('another'), { value: 'initial', untouched: 1 });
    assert.match(readFileSync(file, 'utf8'), /!!js/);
  } finally {
    await app.close();
  }
  const reopened = await bootProfile('alias', paths, launch);
  try {
    assert.equal(reopened.ctx.harnessLoader.get('group/child'), undefined);
    assert.deepEqual(reopened.ctx.harnessLoader.get('another')?.fiber?.effectiveConfig, {
      value: 'initial',
      untouched: 1,
    });
  } finally {
    await reopened.close();
  }
});

test('a third-party plugin uses tools, models and subprocesses from a Profile without Pi or Sessions', async (t) => {
  const { paths, close: closeHome } = await createTestHome();
  t.after(closeHome);
  const directory = initializeProfile('capabilities', paths);
  writeAtomic(
    join(directory, 'cordis.patch.yml'),
    `- insert:
    - id: tasks
      name: '@catyugu/mini-harness/task-runtime'
    - id: tools
      name: '@catyugu/mini-harness/tool-registry'
    - id: llm
      name: '@catyugu/mini-harness/model-catalog'
    - id: process
      name: '@catyugu/mini-harness/native-process'
    - id: agent
      name: '@catyugu/mini-harness/turn-agent'
    - id: consumer
      name: ./consumer.mjs
`,
  );
  writeAtomic(
    join(directory, 'consumer.mjs'),
    `
    import { defineTool } from '@catyugu/mini-harness/tools';
    import { scheduleTools } from '@catyugu/mini-harness/tool-execution';
    export const provide = ['harnessToolScheduler'];
    export const inject = ['harnessTools', 'harnessModels', 'harnessProcess', 'harnessState'];
    export function apply(ctx) {
      ctx.provide('harnessToolScheduler', scheduleTools);
      for (const id of ['adapter-one', 'adapter-two']) {
        const resolve = (choice) => choice.provider === id
          ? { provider: id, id: choice.id }
          : undefined;
        const capabilities = (choice) => ({
          id: choice.id, name: choice.id, input: ['text'],
          contextWindow: 32000, maxTokens: 1024, thinkingLevels: [],
        });
        ctx.harnessModels.register({
          list: () => [{ provider: id, id: 'fixture', name: 'fixture', configured: true, thinkingLevels: [], input: ['text'] }],
          resolve: (choice) => {
            const model = resolve(choice);
            return model && { model, capabilities: capabilities(model) };
          },
        }, {
          async *stream(request) {
            const last = request.messages.at(-1);
            const content = last?.role === 'toolResult'
              ? [{ type: 'text', text: id + ': ' + last.content[0].text }]
              : [{ type: 'toolCall', id: 'standalone-call', name: 'read_model', arguments: {} }];
            yield { type: 'done', message: { role: 'assistant', content, timestamp: Date.now(), stopReason: last?.role === 'toolResult' ? 'stop' : 'toolUse' } };
          },
        });
      }
      ctx.harnessTools.register(defineTool({
        name: 'read_model',
        access: 'always',
        description: 'Read subprocess output',
        parameters: { type: 'object', properties: {} },
        async execute(_args, { signal }) {
          const child = ctx.harnessProcess.start({
            file: process.execPath,
            args: ['-e', 'process.stdout.write(process.env.QUERY)'],
            cwd: ctx.harnessState.paths.cwd,
            env: { QUERY: 'standalone' },
          }, AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]));
          child.stdin.end();
          const [stdout, stderr, status] = await Promise.all([
            Array.fromAsync(child.stdout),
            Array.fromAsync(child.stderr),
            child.finished,
            child.waitForExit(),
          ]);
          if (status.code !== 0) throw new Error(Buffer.concat(stderr).toString());
          return { state: 'finished', content: [{ type: 'text', text: Buffer.concat(stdout).toString() }] };
        },
      }));
    }
  `,
  );
  const app = await bootProfile('capabilities', paths, { interactive: false, shutdown() {} });
  try {
    assert.equal(app.ctx.get('harnessSessions'), undefined);
    assert.equal(app.ctx.get('harnessProfileScopes'), undefined);
    const [tool] = app.ctx.harnessTools.list();
    assert.ok(tool);
    assert.equal(tool.name, 'read_model');
    assert.deepEqual((await runTool(tool, 'call', {})).content, [{ type: 'text', text: 'standalone' }]);
    assert.equal(
      app.ctx.harnessModels.list().some(({ provider }) => provider === 'anthropic'),
      false,
    );
    assert.equal(app.ctx.get('harnessProviderAdministration'), undefined);
    assert.deepEqual(app.ctx.harnessModels.resolve({ provider: 'adapter-one', id: 'dynamic' })?.model, {
      provider: 'adapter-one',
      id: 'dynamic',
    });
    for (const provider of ['adapter-one', 'adapter-two']) {
      const model = { provider, id: 'fixture' };
      assert.deepEqual(app.ctx.harnessModels.resolve(model)?.model, model);
      const signal = AbortSignal.timeout(10000);
      const messages: NativeMessage[] = [
        { role: 'user', content: [{ type: 'text', text: 'Use the tool' }], timestamp: Date.now() },
      ];
      const tools = new Map(app.ctx.harnessTools.list().map((tool) => [tool.name, tool]));
      const scheduler = app.ctx.harnessToolScheduler;
      const schemas = [...tools.values()].map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      }));
      const result = await app.ctx.harnessAgent.run({
        signal,
        scheduleTools: scheduler,
        execution: {},
        prepare() {
          const binding = app.ctx.harnessModels.resolve(model);
          assert.ok(binding);
          return {
            binding,
            request: {
              model,
              messages,
              systemPrompt: '',
              tools: schemas,
            },
            tools,
            bindTool:
              () =>
              async ({ toolCallId, toolName, content, state, timestamp }) => {
                messages.push({ role: 'toolResult', toolCallId, toolName, content, state, timestamp });
              },
          };
        },
        onEvent(event) {
          if (event.type === 'assistant') messages.push(event.message);
        },
      });
      assert.deepEqual(result.content, [{ type: 'text', text: provider + ': standalone' }]);
    }
  } finally {
    await app.close();
  }
});
