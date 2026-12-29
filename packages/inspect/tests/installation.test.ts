import { Context } from '@mini-harness/cordis';
import { startTestProfile, selectTool, waitUntil } from '@mini-harness/test-support';
import { runTool } from '@mini-harness/tool-invocation';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeAtomic, writeJson } from '@mini-harness/file-io';
import { getPaths, ensurePaths } from '@mini-harness/environment';
import { initializeProfile } from '@mini-harness/profile';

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

test('Inspect checks direct installations and source grants without import or activation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-inspect-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  ensurePaths(paths);
  writeJson(join(paths.home, 'cordis.patch.yml'), [
    { insert: [{ id: 'foreign', name: './linked/front.js', disabled: true }] },
  ]);
  const app = await startTestProfile(paths, 'a', [
    { id: 'tools', name: '@catyugu/mini-harness/tool-registry' },
    { id: 'inspect', name: '@catyugu/mini-harness/inspect' },
  ]);
  t.after(() => app.close());
  const { ctx } = app;
  ctx.provide('harnessToolPolicy', () => true);
  const cancellable = selectTool(ctx.harnessTools.list('test'), 'inspect');
  await assert.rejects(runTool(cancellable, 'cancel', { path: 'packages' }, { signal: AbortSignal.abort() }));
  const read = inspector(ctx, 'test');

  const a = join(paths.home, 'profiles', 'a');
  const b = initializeProfile('b', paths);
  const manifest = (directory: string) => join(directory, 'package.json');
  const aProject = JSON.parse(readFileSync(manifest(a), 'utf8'));
  const bProject = JSON.parse(readFileSync(manifest(b), 'utf8'));
  const name = '@fixture/contract';
  const trace = join(root, 'imported');
  const local = join(root, 'linked');
  const foreign = join(b, 'node_modules', name);
  writeJson(manifest(local), {
    name,
    version: '1.0.0',
    exports: {
      '.': { import: { types: './ok.d.mts', default: './marker.mjs' } },
      './src/*': './src/*.js',
      './guide': './guide.md',
      './secret': './.credentials.yaml',
      './escape': './external/private.md',
      './missing': { types: './missing.d.ts' },
      './large': './large.md',
    },
  });
  writeAtomic(
    join(local, 'marker.mjs'),
    "import {writeFileSync} from 'node:fs'; writeFileSync(" + JSON.stringify(trace) + ",'loaded');",
  );
  writeAtomic(join(local, 'ok.d.mts'), 'export type Answer = 42;');
  writeAtomic(join(local, 'guide.md'), 'Public guide');
  writeAtomic(join(local, 'README.md'), 'x'.repeat(5999) + '🌐 tail');
  writeAtomic(join(local, '.credentials.yaml'), 'private');
  writeAtomic(join(local, 'large.md'), 'x'.repeat(512 * 1024 + 1));
  writeAtomic(join(root, 'private.md'), 'private');
  symlinkSync(root, join(local, 'external'), 'junction');
  mkdirSync(join(a, 'node_modules'));
  symlinkSync(local, join(a, 'node_modules', 'linked'), 'junction');
  writeJson(manifest(foreign), { name, version: '2.0.0', exports: { './front': { browser: './front.js' } } });
  writeAtomic(join(foreign, 'README.md'), 'Foreign reference');
  writeAtomic(join(foreign, 'front.js'), 'throw new Error("Must not import")');
  symlinkSync(foreign, join(paths.home, 'linked'), 'junction');
  writeJson(manifest(join(paths.home, 'node_modules', 'missing')), { name: 'missing', version: '3.0.0' });
  writeJson(manifest(join(a, 'node_modules', 'wrong')), { name: 'other', version: '4.0.0' });
  writeJson(manifest(join(a, 'node_modules', 'alias')), {
    name: 'real',
    version: '5.0.0',
    exports: { './host': './host.js' },
  });
  mkdirSync(join(a, 'node_modules', '@fixture'), { recursive: true });
  symlinkSync(local, join(a, 'node_modules', name), 'junction');
  Object.assign(aProject.dependencies, {
    [name]: 'file:' + local,
    missing: '*',
    wrong: '*',
    alias: 'npm:real@5',
  });
  bProject.dependencies[name] = '*';
  writeJson(manifest(a), aProject);
  writeJson(manifest(b), bProject);
  const first = 'packages/profile:a/' + name + '@1.0.0';
  const second = 'packages/profile:b/' + name + '@2.0.0';
  const list = await read('packages');
  assert.ok(list.includes(first));
  assert.match(list, /alias=real@5.0.0/);
  assert.match(await read('packages/real'), /alias\/host · unconditional/);
  assert.doesNotMatch(list, /entry:foreign/);
  await read('packages/entry:foreign/' + name + '@2.0.0/README.md', 'error');
  assert.match(list, /missing \(declared, unavailable\)/);
  assert.match(list, /wrong \(declared, unavailable\)/);
  assert.doesNotMatch(list, /profile:b|3\.0\.0|4\.0\.0|linked/);
  assert.equal(await read(second, 'error'), await read('packages/profile:unknown/hidden@1.0.0', 'error'));
  assert.equal(await read('packages/' + name), await read(first));
  assert.match(await read(first), /import → types: .*import → default/);
  assert.match(await read(first), /No matching package-name declaration/);
  assert.match(await read(first), /\/src\/\*/);
  assert.equal(await read(first + '/root/import/types'), 'export type Answer = 42;');
  assert.equal(await read(first + '/export/guide'), 'Public guide');
  const page = await read(first + '/README.md');
  const next = /\n\nNext: (\S+)$/.exec(page);
  assert.ok(next);
  assert.equal(page.slice(0, next.index) + (await read(next[1]!)), 'x'.repeat(5999) + '🌐 tail');
  await read(first + '/README.md#3', 'error');
  for (const suffix of [
    '/export/escape',
    '/export/missing/types',
    '/export/large',
    '/export/secret',
    '/root/import/default',
    '/../private.md',
    '/.credentials.yaml',
    '/package.json',
  ])
    await read(first + suffix, 'error');
  aProject.miniHarness.inspect = { profiles: ['b', '../escape', 'file:/tmp', 'node_modules'] };
  writeJson(manifest(a), aProject);
  assert.doesNotMatch(await read(''), /escape|file:\/|node_modules/);
  assert.equal(await read('packages/' + name), first + '\n' + second);
  assert.match(await read(second), /\/front · browser · no types/);
  assert.equal(await read(second + '/README.md'), 'Foreign reference');
  delete aProject.miniHarness.inspect;
  writeJson(manifest(a), aProject);
  assert.equal(await read('packages'), list);
  await read(second + '/README.md', 'error');
  writeJson(manifest(local), { name, version: '1.0.1' });
  await read(first, 'error');
  const module = join(a, 'fixture.mjs');
  writeAtomic(
    module,
    'export const Config = { jsonSchema: ' +
      JSON.stringify({
        type: 'object',
        'x-config-target': 'profile',
        required: ['secret'],
        properties: {
          secret: { type: 'string', default: 'never' },
          notPublic: { 'x-editable': true, type: 'string', default: 'never' },
          publicOnly: { 'x-public': true, type: 'string', enum: ['a', 'b'], default: 'never' },
          nested: {
            'x-public': true,
            'x-editable': true,
            type: 'object',
            properties: { secret: { type: 'string' } },
            examples: ['never'],
          },
          ref: { 'x-public': true, $ref: '#/secret' },
        },
      }) +
      ', "~standard": {validate(value){return {value}}} }; export function apply(){}',
  );
  writeAtomic(
    join(a, 'waiting.mjs'),
    "export const inject = ['late']; export function apply(){throw new Error('private details')}",
  );
  await ctx.harnessProfile.update([
    {
      insert: [
        { id: 'probe', name: './fixture.mjs', config: { secret: 'private', publicOnly: 'a' } },
        { id: 'waiting', name: './waiting.mjs' },
        { id: 'other', name: './fixture.mjs', disabled: true },
      ],
    },
  ]);
  assert.match(await read('plugins/probe'), /local module[\s\S]+no package is implied/);
  assert.deepEqual(JSON.parse(await read('plugins/probe/config')), {
    publicOnly: { type: 'string', enum: ['a', 'b'], editable: false },
    nested: { type: 'object', editable: true, writeTargets: ['profile'] },
    ref: { schema: 'unavailable', editable: false },
  });
  assert.match(await read('plugins/other/config'), /disabled/);
  assert.match(await read('plugins/waiting'), /waiting\nUnsatisfied services: late\n/);
  ctx.provide('late', true);
  await waitUntil(() => ctx.harnessLoader.get('waiting')?.error, Boolean);
  const failed = await read('plugins/waiting');
  assert.match(failed, /failed/);
  assert.match(await read('plugins/waiting/config'), /failed: no active schema/);
  assert.doesNotMatch(failed, /private details/);
  assert.equal(existsSync(trace), false);
});
