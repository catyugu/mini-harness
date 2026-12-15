import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { waitUntil } from '../support/api-fixture.ts';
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
  t.after(async () => {
    await command('stop');
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(home, { mode: 0o700 });
  await assert.rejects(command('status'), { code: 1, stdout: 'mini-harness is not running\n' });
  const marker = join(root, 'activation.log');
  const overlay = join(root, 'extra.yml');
  writeFileSync(
    join(root, 'observe.mjs'),
    `import { appendFileSync } from 'node:fs';
    export function apply() { appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n'); }`,
  );
  writeFileSync(overlay, JSON.stringify([{ insert: [{ id: 'observe', name: './observe.mjs' }] }]));
  const args = ['--cwd', cwd, '--patch', overlay, '--detached', '--port', '0'];
  const { stdout } = await withStartupDiagnostics(home, () => command('web', ...args));
  const pid = /started independently \(PID (\d+)\)/.exec(stdout)?.[1];
  assert.ok(pid);
  assert.equal(readFileSync(marker, 'utf8').trim(), pid);
  const token = /#token=([a-f0-9]{64})/.exec(stdout)?.[1];
  assert.ok(token);
  assert.equal(existsSync(join(home, 'server.json')), false);
  assert.ok(!readFileSync(join(home, 'server.log'), 'utf8').includes(token));
  const announced = /http:\/\/\S+/.exec(stdout)?.[0];
  assert.ok(announced);
  const base = new URL(announced).origin;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const reported = (await command('status')).stdout;
  assert.ok(reported.includes(' at ' + announced), reported);
  assert.match(reported, new RegExp('PID ' + pid));
  const shell = await fetch(announced);
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /<div id="viewRoot">/);
  assert.equal(existsSync(join(home, 'instance-credential.json')), false);
  const response = await fetch(base + '/api/bootstrap', {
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
    body: JSON.stringify({ patches: [{ id: 'core:transport', disabled: true }] }),
  }).catch(() => {});
  await waitUntil(bootstrap, (response) => response?.ok === true);
  assert.doesNotMatch(
    readFileSync(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'),
    /core:transport/,
  );
  assert.match((await command('status')).stdout, new RegExp(String(pid)));
  await assert.rejects(command('web', '--cwd', cwd, '--port', '0'), /already running/);
  assert.equal((await fetch(base + '/api/shutdown', { method: 'POST' })).status, 401);
  assert.match((await command('stop')).stdout, /stopped/);
  assert.equal(existsSync(join(home, 'server.json')), false);
  await assert.rejects(command('status'), /Command failed/);
  const rescue = join(home, 'profiles', 'rescue');
  mkdirSync(rescue, { recursive: true });
  writeFileSync(join(rescue, 'package.json'), '{"old":true}');
  writeFileSync(join(rescue, 'cordis.patch.yml'), 'old invalid patch');
  const restarted = await withStartupDiagnostics(home, () =>
    command('rescue', '--from-default-profile', 'web', ...args),
  );
  const newPid = /started independently \(PID (\d+)\)/.exec(restarted.stdout)?.[1];
  assert.ok(newPid);
  assert.match((await command('status')).stdout, /Profile rescue/);
  assert.deepEqual(readFileSync(marker, 'utf8').trim().split('\n'), [pid, newPid]);
  assert.equal(readFileSync(join(rescue, 'cordis.patch.yml'), 'utf8'), '[]\n');
  const replacement = /#token=([a-f0-9]{64})/.exec(restarted.stdout)?.[1];
  assert.ok(replacement);
  assert.notEqual(replacement, token);
  const restartedAddress = /http:\/\/\S+/.exec(restarted.stdout)?.[0];
  assert.ok(restartedAddress);
  const restartedBase = new URL(restartedAddress).origin;
  assert.equal(
    (await fetch(restartedBase + '/api/bootstrap', { headers: { Authorization: 'Bearer ' + replacement } }))
      .status,
    200,
  );
  assert.equal(
    (
      await fetch(restartedBase + '/api/bootstrap', {
        headers: { Authorization: 'Bearer ' + token },
      })
    ).status,
    401,
  );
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
  assert.equal(existsSync(join(home, 'sessions')), false);
  assert.match((await command('stop')).stdout, /stopped/);
  await running;

  const imported = join(root, 'imported');
  const applied = join(root, 'applied');
  writeFileSync(
    join(profile, 'entry.mjs'),
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(imported)}, 'entry');
export const cli = { options: { message: { type: 'string', short: 'm', description: 'Message' } } };
export const inject = ['harnessLaunch'];
export function apply(ctx) {
  appendFileSync(${JSON.stringify(applied)}, 'entry');
  for (const name of ['harnessAgent', 'harnessSessions', 'harnessWeb']) {
    if (ctx.get(name) !== undefined) throw new Error('Unexpected service: ' + name);
  }
  const values = ctx.harnessLaunch.values;
  if (!Object.isFrozen(values)) throw new Error('Invocation arguments must be immutable');
  ctx.on('harness/open', () => {
    console.log(JSON.stringify(values));
    ctx.harnessLaunch.shutdown();
  });
}`,
  );
  writeFileSync(
    join(root, 'quiet.mjs'),
    "export const cli = { options: { quiet: { type: 'boolean', description: 'Quiet' } } }; export function apply() {}",
  );
  writeFileSync(
    join(profile, 'dynamic.mjs'),
    "export const cli = { options: { dynamic: { type: 'boolean', description: 'Potentially enabled' } } }; export function apply() { throw Error('Disabled plugin activated'); }",
  );
  writeFileSync(join(profile, 'opaque.mjs'), 'export function apply() {}');
  const file = join(profile, 'cordis.patch.yml');
  const source = `- insert:
    - id: entry
      name: ./entry.mjs
    - id: same-module
      name: ./entry.mjs
      disabled: !!js "true"
    - id: dynamic
      name: ./dynamic.mjs
      disabled: !!js "true"
    - id: disabled-group
      name: cordis:group
      group: true
      disabled: true
      config:
        - id: absent
          name: ./missing.mjs
    - id: opaque
      name: ./opaque.mjs
      group: true
      disabled: !!js "true"
      config:
        - id: opaque-child
          name: ./missing.mjs
    - id: browser
      name: ./missing.mjs
      runtime: browser
`;
  writeFileSync(file, source);
  const overlay = join(root, 'cli.yml');
  writeFileSync(
    overlay,
    JSON.stringify([
      {
        insert: [
          { id: 'group', name: 'cordis:group', group: true, config: [{ id: 'quiet', name: './quiet.mjs' }] },
        ],
      },
    ]),
  );
  const prefix = ['independent', '--patch', overlay];
  const help = (await command(...prefix, '--help')).stdout;
  for (const option of ['--message', '--quiet', '--dynamic']) assert.ok(help.includes(option));
  assert.equal(help.match(/--message/g)?.length, 1);
  assert.equal(readFileSync(imported, 'utf8'), 'entry');
  assert.equal(existsSync(applied), false);
  assert.equal(readFileSync(file, 'utf8'), source);
  const appArgs = ['--', '-m', 'status', '--quiet', '--dynamic'];
  assert.equal(
    (await command(...prefix, ...appArgs)).stdout,
    JSON.stringify({ message: 'status', quiet: true, dynamic: true }) + '\n',
  );
  assert.equal(readFileSync(applied, 'utf8'), 'entry');
  for (const [name, short, pattern] of [
    ['message', 'q', /Conflicting CLI option --message/],
    ['other', 'm', /Conflicting CLI alias -m/],
    ['cwd', 'q', /Conflicting CLI option --cwd/],
  ] as const) {
    writeFileSync(
      join(profile, 'conflict.mjs'),
      `export const cli = { options: { "${name}": { type: 'boolean', short: "${short}", description: 'Conflict' } } }; export function apply() {}`,
    );
    writeFileSync(file, source + '    - id: conflict\n      name: ./conflict.mjs\n');
    await assert.rejects(command(...prefix, '--help'), pattern);
  }
  writeFileSync(
    join(profile, 'conflict.mjs'),
    "export const cli = { options: { option: { type: 'boolean', description: 'Invalid', multiple: true } } }; export function apply() {}",
  );
  await assert.rejects(command(...prefix, '--help'), /Invalid CLI declaration/);
  writeFileSync(file, source);
  await assert.rejects(command('independent', '--detached'), /Unknown option/);
  assert.equal(existsSync(join(home, 'server.json')), false);
  assert.equal(existsSync(join(home, 'sessions')), false);
  writeFileSync(
    join(profile, 'entry.mjs'),
    "export const inject = ['missingService']; export function apply() {}",
  );
  writeFileSync(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'entry', name: './entry.mjs' }] }]),
  );
  const optional = command('independent');
  await waitUntil(
    () =>
      command('status').then(
        ({ stdout }) => stdout,
        () => '',
      ),
    (text) => text.includes('is running (Profile independent'),
  );
  await command('stop');
  await optional;
  const manifest = join(profile, 'package.json');
  writeFileSync(
    manifest,
    JSON.stringify({ miniHarness: { profile: { bundles: [], requires: { entries: ['entry'] } } } }),
  );
  await assert.rejects(command('independent'), /Required plugin entry is inactive/);
  writeFileSync(join(profile, 'cordis.patch.yml'), '[]\n');
  await assert.rejects(command('independent'), /Required plugin entry is inactive/);
  writeFileSync(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'entry', name: './entry.mjs', disabled: true }] }]),
  );
  await assert.rejects(command('independent'), /Required plugin entry is inactive/);
  writeFileSync(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'entry', name: './entry.mjs' }] }]),
  );
  writeFileSync(
    join(profile, 'entry.mjs'),
    "export function apply() { throw new Error('Actual startup failure'); }",
  );
  await assert.rejects(command('independent'), /Actual startup failure/);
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
      [resolve('dist/bin/mini-harness.js'), 'web', '--cwd', root, '--port', String(address.port)],
      { env: { ...process.env, MINI_HARNESS_HOME: join(root, 'home') }, timeout: 6000 },
    );
  await assert.rejects(call(), /HTTP port is already in use/);
  await assert.rejects(call(), /HTTP port is already in use/);
  assert.equal(existsSync(join(root, 'home', 'server.json')), false);
});
