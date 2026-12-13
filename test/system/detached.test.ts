import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { waitUntil } from '../support/api-fixture.ts';

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const execute = promisify(execFile);

test('--detached starts an independent, accessible server', { timeout: 50000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-detached-'));
  const cwd = join(root, 'work');
  const home = join(root, 'home');
  mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const port = await unusedPort();
  const cli = resolve('dist/bin/mini-harness.js');
  const env = { ...process.env, MINI_HARNESS_HOME: home };
  const command = (...args: string[]) => execute(process.execPath, [cli, ...args], { env, timeout: 35000 });
  mkdirSync(home, { mode: 0o700 });
  await assert.rejects(command('status'), { code: 1, stdout: 'mini-harness is not running\n' });
  const args = ['--cwd', cwd, '--detached', '--port', String(port)];
  const { stdout } = await command(...args);
  try {
    const pid = /started independently \(PID (\d+)\)/.exec(stdout)?.[1];
    assert.ok(pid);
    const token = /#token=([a-f0-9]{64})/.exec(stdout)?.[1];
    assert.ok(token);
    assert.equal(existsSync(join(home, 'server.json')), false);
    assert.ok(!readFileSync(join(home, 'server.log'), 'utf8').includes(token));
    const announced = /http:\/\/\S+/.exec(stdout)?.[0];
    assert.ok(announced);
    const base = new URL(announced).origin;
    assert.equal(base, 'http://127.0.0.1:' + port);
    const reported = (await command('status')).stdout;
    assert.ok(reported.includes(' at ' + announced), reported);
    assert.match(reported, new RegExp('PID ' + pid));
    const shell = await fetch(announced);
    assert.equal(shell.status, 200);
    assert.match(await shell.text(), /<div id="viewRoot">/);
    const credentialPath = join(home, 'instance-credential.json');
    renameSync(credentialPath, credentialPath + '.held');
    try {
      // Status is a query of the authenticated live process, not of the persisted browser token.
      assert.equal((await command('status')).stdout, reported);
    } finally {
      renameSync(credentialPath + '.held', credentialPath);
    }
    const response = await fetch('http://127.0.0.1:' + port + '/api/bootstrap', {
      headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.ok(Array.isArray(data.ui));
    const bootstrap = () =>
      fetch(base + '/api/bootstrap', {
        headers: { Authorization: 'Bearer ' + token },
      }).catch(() => undefined);
    await fetch(base + '/api/settings', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ patches: { plugins: [{ id: 'core:transport', disabled: true }] } }),
    }).catch(() => {});
    await waitUntil(bootstrap, (response) => response?.ok === true);
    assert.doesNotMatch(
      readFileSync(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
      /core:transport/,
    );
    assert.match((await command('status')).stdout, new RegExp(String(pid)));
    const otherPort = await unusedPort();
    await assert.rejects(command('--cwd', cwd, '--port', String(otherPort)), /already running/);
    assert.equal((await fetch(base + '/api/shutdown', { method: 'POST' })).status, 401);
    assert.match((await command('stop')).stdout, /stopped/);
    assert.equal(existsSync(join(home, 'server.json')), false);
    await assert.rejects(command('status'), /Command failed/);
    const restarted = await command(...args);
    assert.match(restarted.stdout, new RegExp('#token=' + token));
    await command('stop');
    const reset = await command(...args, '--reset-token');
    const replacement = /#token=([a-f0-9]{64})/.exec(reset.stdout)?.[1];
    assert.ok(replacement);
    assert.notEqual(replacement, token);
    assert.equal(
      (await fetch(base + '/api/bootstrap', { headers: { Authorization: 'Bearer ' + token } })).status,
      401,
    );
  } finally {
    await command('stop');
  }
});

test('an empty Profile and an unrelated plugin require no Web runtime', { timeout: 50000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-process-'));
  const home = join(root, 'home');
  const profile = join(home, 'profiles', 'independent');
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ miniHarness: { profile: { bundles: [] } } }));
  writeFileSync(join(profile, 'cordis.patch.yml'), '[]\n');
  const command = (...args: string[]) =>
    execute(process.execPath, [resolve('dist/bin/mini-harness.js'), ...args], {
      env: { ...process.env, MINI_HARNESS_HOME: home },
      timeout: 35000,
    });
  t.after(async () => {
    await command('stop');
    rmSync(root, { recursive: true, force: true });
  });
  const running = command('independent', '--cwd', root);
  const status = await Promise.race([
    running.then(() => {
      throw new Error('Empty Profile exited before Stop');
    }),
    waitUntil(
      () =>
        command('status').then(
          ({ stdout }) => stdout,
          () => '',
        ),
      (stdout) => stdout.includes('is running (Profile independent, PID '),
    ),
  ]);
  assert.doesNotMatch(status, /https?:/);
  assert.equal(existsSync(join(home, 'instance-credential.json')), false);
  assert.equal(existsSync(join(home, 'sessions')), false);
  assert.match((await command('stop')).stdout, /stopped/);
  await running;

  writeFileSync(
    join(profile, 'entry.mjs'),
    `export const inject = ['harnessLaunch'];
export function apply(ctx) {
  for (const name of ['harnessAgent', 'harnessSessions', 'harnessWeb']) {
    if (ctx.get(name) !== undefined) throw new Error('Unexpected service: ' + name);
  }
  const args = ctx.harnessLaunch.args;
  if (!Object.isFrozen(args)) throw new Error('Invocation arguments must be immutable');
  ctx.on('harness/open', () => {
    console.log(JSON.stringify(args));
    ctx.harnessLaunch.shutdown();
  });
}`,
  );
  writeFileSync(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'entry', name: './entry.mjs', required: true }] }]),
  );
  const appArgs = ['--detached', '--version', '--cwd', 'status', '--', '--help'];
  assert.equal((await command('independent', ...appArgs)).stdout, JSON.stringify(appArgs) + '\n');
  assert.equal(existsSync(join(home, 'server.json')), false);
  assert.equal(existsSync(join(home, 'instance-credential.json')), false);
  assert.equal(existsSync(join(home, 'sessions')), false);
  writeFileSync(
    join(profile, 'entry.mjs'),
    "export const inject = ['missingService']; export function apply() {}",
  );
  writeFileSync(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'entry', name: './entry.mjs', required: true }] }]),
  );
  await assert.rejects(command('independent'), /Required plugin entry is inactive/);
  await assert.rejects(command('status'), { code: 1 });
});

test('port collisions fail promptly and release the instance lock', { timeout: 20000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-port-test-'));
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  });
  const address = listener.address();
  assert.ok(address && typeof address === 'object');
  const call = () =>
    execute(
      process.execPath,
      [resolve('dist/bin/mini-harness.js'), '--cwd', root, '--port', String(address.port)],
      { env: { ...process.env, MINI_HARNESS_HOME: join(root, 'home') }, timeout: 6000 },
    );
  await assert.rejects(call(), /HTTP port is already in use/);
  await assert.rejects(call(), /HTTP port is already in use/);
  assert.equal(existsSync(join(root, 'home', 'server.json')), false);
});
