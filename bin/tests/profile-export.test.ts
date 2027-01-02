import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import { writeAtomic, writeJson } from '@mini-harness/file-io';

test('launcher exports effective and default YAML without importing plugins', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-cli-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, MINI_HARNESS_HOME: join(root, 'home') };
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ['dist/bin/mini-harness.js', ...args], {
      env,
      encoding: 'utf8',
      timeout: 30000,
    });
  const extra = join(root, 'extra.yml');
  writeJson(extra, [
    { id: 'git-diff', disabled: true },
    { insert: [{ id: 'missing-server', name: 'not-installed-server' }] },
  ]);
  assert.match(cli('web', '--dump-config'), /core:web-server/);
  assert.equal(existsSync(env.MINI_HARNESS_HOME), false);
  assert.throws(() => cli('web', '--patch', extra, '--help'), /not-installed-server/);
  assert.equal(existsSync(env.MINI_HARNESS_HOME), false);
  assert.match(cli('new', '--from-default-profile', 'web', '--dump-default-config'), /core:web-server/);
  assert.equal(existsSync(env.MINI_HARNESS_HOME), false);
  const local = join(env.MINI_HARNESS_HOME, 'local.mjs');
  writeAtomic(local, "import '@catyugu/mini-harness/cordis'; export function apply() {}");
  const homePatch = join(env.MINI_HARNESS_HOME, 'cordis.patch.yml');
  writeJson(homePatch, [{ insert: [{ id: 'local', name: './local.mjs' }] }]);
  assert.match(cli('web', '--help'), /--detached/);
  writeAtomic(local, "import 'missing-local-dependency'; export function apply() {}");
  assert.throws(() => cli('web', '--help'), /Prepare its dependencies with the Profile plugin command/);
  assert.equal(existsSync(join(env.MINI_HARNESS_HOME, 'node_modules')), false);
  assert.equal(existsSync(join(env.MINI_HARNESS_HOME, 'profiles')), false);
  rmSync(homePatch);
  const config = cli('rescue', '--from-default-profile', 'web', '--patch', extra, '--dump-config');
  const gitDiff = (yaml: string) => parse(yaml).find(({ id }: { id: string }) => id === 'git-diff');
  assert.equal(gitDiff(config).disabled, true);
  assert.equal(existsSync(join(env.MINI_HARNESS_HOME, 'profiles')), false);
  cli('rescue', '--from-default-profile', 'web', '--init-only');
  assert.notEqual(gitDiff(cli('rescue', '--dump-default-config')).disabled, true);
  assert.equal(JSON.parse(cli('--dump-config-schema')).type, 'array');
  const file = join(env.MINI_HARNESS_HOME, 'profiles', 'rescue', 'cordis.patch.yml');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /git-diff/);
  writeAtomic(file, 'not: a valid layer');
  assert.throws(() => cli('rescue', '--dump-config'), /Invalid Profile configuration/);
  assert.throws(() => cli('--profile', extra, '--dump-config'), /explicit Profile/);
  const manifest = join(env.MINI_HARNESS_HOME, 'profiles', 'rescue', 'package.json');
  const before = readFileSync(manifest, 'utf8');
  assert.throws(() => cli('rescue', '--replace-profile', 'web', '--port', 'invalid'), /Invalid port/);
  assert.throws(() => cli('rescue', '--replace-profile', 'missing'), /Unknown Profile/);
  assert.throws(() => cli('rescue', '--replace-profile', 'web', '--dump-config'), /Conflicting dump/);
  assert.throws(() => cli('rescue', '--replace-profile', 'web', '--help'), /Cannot combine help/);
  assert.throws(
    () => cli('rescue', '--replace-profile', 'web', '--from-default-profile', 'web'),
    /one Profile template/,
  );
  const marker = join(env.MINI_HARNESS_HOME, 'profiles', 'user', 'keep');
  writeAtomic(marker, 'untouched');
  assert.throws(() => cli('user', '--from-default-profile', 'web', '--init-only'), /already exists/);
  assert.equal(readFileSync(marker, 'utf8'), 'untouched');
  const old = join(env.MINI_HARNESS_HOME, 'profiles', 'rescue', 'node_modules', 'old-plugin');
  writeJson(join(old, 'package.json'), { name: 'old-plugin', type: 'module', exports: './index.mjs' });
  writeAtomic(join(old, 'index.mjs'), 'export function apply() {}');
  writeJson(extra, [{ insert: [{ id: 'old', name: 'old-plugin' }] }]);
  assert.throws(
    () => cli('rescue', '--replace-profile', 'web', '--patch', extra, '--port', '0'),
    /old-plugin/,
  );
  assert.equal(readFileSync(manifest, 'utf8'), before);
  assert.equal(readFileSync(file, 'utf8'), 'not: a valid layer');
  assert.ok(existsSync(old));

  // Node resolves the junction to a surviving directory, but its original path will disappear.
  const external = join(root, 'external-plugin');
  writeAtomic(join(external, 'index.mjs'), 'export function apply() {}');
  const linked = join(old, '..', 'linked-plugin');
  symlinkSync(external, linked, 'junction');
  writeJson(extra, [
    {
      insert: [{ id: 'linked', name: './home/profiles/rescue/node_modules/linked-plugin/index.mjs' }],
    },
  ]);
  assert.throws(
    () => cli('rescue', '--replace-profile', 'web', '--patch', extra, '--port', '0', '--no-open'),
    /Module belongs to the replaced Profile: .*linked-plugin/,
  );
  assert.equal(readFileSync(manifest, 'utf8'), before);
  assert.equal(readFileSync(file, 'utf8'), 'not: a valid layer');
  assert.ok(existsSync(join(linked, 'index.mjs')));

  const ownOverlay = join(env.MINI_HARNESS_HOME, 'profiles', 'rescue', 'overlay.yml');
  writeJson(ownOverlay, []);
  const tree = () => readdirSync(env.MINI_HARNESS_HOME, { recursive: true }).sort();
  const entries = tree();
  assert.throws(
    () => cli('rescue', '--replace-profile', 'web', '--patch', ownOverlay),
    /Patch belongs to the replaced Profile/,
  );
  assert.match(
    cli('rescue', '--from-default-profile', 'headless', '--patch', ownOverlay, '--dump-config'),
    /id: headless/,
  );
  assert.match(cli('rescue', '--from-default-profile', 'web', '--dump-default-config'), /core:web-server/);
  assert.deepEqual(tree(), entries);
  assert.equal(readFileSync(manifest, 'utf8'), before);
  assert.equal(readFileSync(file, 'utf8'), 'not: a valid layer');
  assert.ok(existsSync(join(linked, 'index.mjs')));
  writeAtomic(file, '[]\n');
  const validManifest = readFileSync(manifest, 'utf8');
  for (const invalid of [
    { requires: ['entry'] },
    { requires: { services: ['service', 'service'] } },
    { requires: { entries: ['group/child'] } },
    { toggles: ['group/child'] },
  ]) {
    const data = JSON.parse(validManifest);
    Object.assign(data.miniHarness.profile, invalid);
    writeJson(manifest, data);
    const invalidManifest = readFileSync(manifest, 'utf8');
    assert.throws(() => cli('rescue', '--dump-config'), /Invalid Profile manifest/);
    assert.throws(() => cli('rescue', '--help'), /Invalid Profile manifest/);
    assert.equal(readFileSync(manifest, 'utf8'), invalidManifest);
  }
  writeAtomic(manifest, validManifest);
});
