import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { withStartupDiagnostics } from '../support/profile.ts';

const execute = promisify(execFile);

test('--detached starts an independent, accessible server', { timeout: 50000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-detached-'));
  const cwd = join(root, 'work');
  const home = join(root, 'home');
  mkdirSync(cwd);
  const cli = resolve('dist/bin/mini-harness.js');
  const env = { ...process.env, MINI_HARNESS_HOME: home };
  const command = (...args: string[]) => execute(process.execPath, [cli, ...args], { env, timeout: 35000 });
  const ids = new Set<string>();
  t.after(async () => {
    for (const id of ids) await command('stop', id);
    await command('stop');
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(home, { mode: 0o700 });
  await assert.rejects(command('status'), { code: 1, stdout: 'mini-harness is not running\n' });
  const marker = join(root, 'activation.log');
  const verbose = join(root, 'verbose');
  const overlay = join(root, 'extra.yml');
  writeFileSync(
    join(root, 'observe.mjs'),
    `import { appendFileSync,existsSync } from 'node:fs';
    export function apply(ctx) {
      ctx.on('harness/status', () => existsSync(${JSON.stringify(verbose)})?'x'.repeat(9000):undefined);
      appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n'); }`,
  );
  writeFileSync(overlay, JSON.stringify([{ insert: [{ id: 'observe', name: './observe.mjs' }] }]));
  const launch = async (...args: string[]) => {
    const { stdout } = await withStartupDiagnostics(home, () =>
      command(...args, '--cwd', cwd, '--detached', '--port', '0'),
    );
    const pid = /started independently \(PID (\d+)\)/.exec(stdout)?.[1];
    const id = /Instance ([a-f0-9-]{36})/.exec(stdout)?.[1];
    const url = /http:\/\/127\.0\.0\.1:\d+\S*/.exec(stdout)?.[0];
    const token = /#token=([a-f0-9]{64})/.exec(stdout)?.[1];
    assert.ok(id && pid && url && token);
    ids.add(id);
    const base = new URL(url).origin;
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(!readFileSync(join(home, 'server.log'), 'utf8').includes(token));
    return { id, pid, url, base, token };
  };
  const bootstrap = (base: string, token: string) =>
    fetch(base + '/api/bootstrap', { headers: { Authorization: 'Bearer ' + token } });
  const patch = ['--patch', overlay];
  const { id: firstId, pid, token, url: announced, base } = await launch('web', ...patch);
  assert.equal(readFileSync(marker, 'utf8').trim(), pid);
  assert.equal(existsSync(join(home, 'server.json')), false);
  const reported = (await command('status')).stdout;
  assert.ok(reported.includes(' at ' + announced), reported);
  assert.match(reported, new RegExp('PID ' + pid));
  const shell = await fetch(announced);
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /<div id="viewRoot">/);
  assert.equal(existsSync(join(home, 'instance-credential.json')), false);
  const response = await bootstrap(base, token);
  assert.equal(response.status, 200);
  assert.ok(Array.isArray((await response.json()).ui));
  const { id: secondId, url: secondAddress, base: other } = await launch('web');
  assert.notEqual(other, base);
  assert.notEqual(secondId, firstId);
  const list = (await command('status')).stdout;
  assert.ok(list.includes(firstId) && list.includes(secondId));
  assert.ok(!(await command('status', firstId)).stdout.includes(secondId));
  await assert.rejects(command('stop'), (err: Error) => {
    assert.ok(
      err.message.includes(firstId) && err.message.includes(secondId) && !err.message.includes('#token'),
    );
    return true;
  });
  // An unverifiable owner is not a reason to assume the other one is alone.
  const file = join(home, 'instances', secondId + '.json');
  const control = readFileSync(file);
  try {
    writeFileSync(file, '""');
    await assert.rejects(command('stop'), /Cannot verify instance/);
    await assert.rejects(command('web', 'plugin', 'list'), /Offline maintenance/);
    assert.equal((await command('status', firstId)).stdout, reported);
  } finally {
    writeFileSync(file, control);
  }
  assert.equal((await fetch(secondAddress)).status, 200);
  assert.match((await command('stop', secondId)).stdout, /stopped/);
  assert.equal((await command('status')).stdout, reported);
  assert.equal((await fetch(announced)).status, 200);
  assert.equal((await fetch(base + '/api/shutdown', { method: 'POST' })).status, 401);
  // The stop exchange cannot depend on arbitrary plugin status output.
  writeFileSync(verbose, '');
  await assert.rejects(command('status', firstId), /Invalid instance response/);
  assert.match((await command('stop')).stdout, /stopped/);
  rmSync(verbose);
  assert.equal(existsSync(join(home, 'server.json')), false);
  await assert.rejects(command('status'), /Command failed/);
  const rescue = join(home, 'profiles', 'rescue');
  mkdirSync(rescue, { recursive: true });
  writeFileSync(join(rescue, 'package.json'), '{"old":true}');
  writeFileSync(join(rescue, 'cordis.patch.yml'), 'old invalid patch');
  const next = await launch('rescue', '--from-default-profile', 'web', ...patch);
  assert.match((await command('stop', firstId)).stdout, /not running/);
  assert.match((await command('status')).stdout, /Profile rescue/);
  assert.deepEqual(readFileSync(marker, 'utf8').trim().split('\n'), [pid, next.pid]);
  assert.equal(readFileSync(join(rescue, 'cordis.patch.yml'), 'utf8'), '[]\n');
  assert.notEqual(next.token, token);
  assert.equal((await bootstrap(next.base, next.token)).status, 200);
  assert.equal((await bootstrap(next.base, token)).status, 401);
});
