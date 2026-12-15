import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { waitUntil } from '../support/api-fixture.ts';
import { withStartupDiagnostics } from '../support/profile.ts';

const execute = promisify(execFile);

test('launcher dispatches a command before it consults the instance lock', { timeout: 90000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-command-dispatch-'));
  const home = join(root, 'home');
  const cwd = join(root, 'work');
  mkdirSync(cwd);
  const cli = resolve('dist/bin/mini-harness.js');
  const env = { ...process.env, MINI_HARNESS_HOME: home };
  const run = async (...args: string[]) =>
    (await execute(process.execPath, [cli, ...args], { env, timeout: 30000 })).stdout;
  // A configuration mistake must reach the user instead of the running instance's state error.
  const usageError = (args: string[], pattern: RegExp) =>
    assert.rejects(run(...args), (error: Error) => {
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /already running or starting/);
      return true;
    });
  const runningPid = async () => /PID (\d+)/.exec(await run('status'))?.[1];
  t.after(async () => {
    await run('stop');
    rmSync(root, { recursive: true, force: true });
  });

  assert.equal(await run(), await run('--help'));
  assert.doesNotMatch(await run('--help'), /--detached/);
  assert.match(await run('web', '--help'), /--port <number>/);
  assert.match(await run('headless', '--help'), /--prompt <text>/);
  assert.match(await run('web', '--dump-config'), /core:web-server/);
  assert.match(await run('headless', '--dump-default-config'), /id: headless/);
  assert.match(await run('stop'), /not running/);
  await assert.rejects(run('status'), { code: 1 });
  await usageError(['--port', '0'], /explicit Profile/);
  await usageError(['--profile', 'web'], /explicit Profile/);
  await usageError(['plugin', '--profile', 'web', 'list'], /explicit Profile/);
  assert.equal(existsSync(home), false);

  assert.match(
    await withStartupDiagnostics(home, () => run('web', '--cwd', cwd, '--detached', '--port', '0')),
    /started independently \(PID \d+\)/,
  );

  await usageError(['nosuchprofile'], /Unknown Profile: nosuchprofile/);
  await usageError(['nosuchprofile', 'status'], /Unknown Profile: nosuchprofile/);

  // Inspection does not activate another runtime or touch the running process.
  const status = await run('status');
  const credential = readFileSync(join(home, 'instance-control.json'), 'utf8');
  const file = join(home, 'profiles', 'web', 'cordis.patch.yml');
  const before = readFileSync(file, 'utf8');
  assert.match(await run('web', '--help'), /--detached/);
  assert.match(await run('headless', '--help'), /--prompt <text>/);
  assert.match(await run('web', '--dump-config'), /core:web-server/);
  assert.match(await run('headless', '--dump-default-config'), /id: headless/);
  const custom = join(home, 'profiles', 'custom');
  mkdirSync(custom);
  writeFileSync(join(custom, 'package.json'), JSON.stringify({ miniHarness: { profile: { bundles: [] } } }));
  assert.match(await run('custom', '--help'), /mini-harness custom/);
  assert.equal(existsSync(join(custom, 'node_modules')), false);
  assert.equal(existsSync(join(home, 'profiles', 'headless')), false);
  await usageError(['web', 'status'], /Unexpected argument/);
  await usageError(['web', 'stop'], /Unexpected argument/);
  await usageError(['web', '--dump-config', '--dump-default-config'], /one dump mode/);
  await usageError(['web', '--dump-config', '--port', '0'], /Conflicting dump/);
  await usageError(['web', '--from-default-profile', 'web', '--help'], /Cannot combine help/);
  await assert.rejects(run('headless', '--port', '3838'), /Unknown option/);
  await assert.rejects(run('headless', '--detached'), /Unknown option/);
  await assert.rejects(run('web', '--port', 'invalid'), /Invalid port/);
  await assert.rejects(run('web', '--port', ''), /Invalid port/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(readFileSync(join(home, 'instance-control.json'), 'utf8'), credential);
  assert.equal(await run('status'), status);
  // #174 appends the instance's openable address to this line, so only the identity is asserted here.
  assert.match(status, /^mini-harness is running \(Profile web, PID \d+\)(?: at \S+)?\n$/);
  const pid = /PID (\d+)/.exec(status)?.[1];
  assert.ok(pid);
  assert.equal(await runningPid(), pid);

  // The lock still refuses a second instance of the same home and names what holds it.
  const refusal = await run('web', '--cwd', cwd, '--port', '0').catch((error: Error) => error.message);
  assert.match(refusal, new RegExp(`already running \\(Profile web, PID ${pid}\\)`));
  assert.ok(refusal.includes(home));
  assert.equal(await runningPid(), pid);

  await assert.rejects(run('headless', '--prompt', 'Busy'), /already running/);
  assert.match(await run('stop'), /^mini-harness stopped\n$/);
  await assert.rejects(run('status'), { code: 1 });
});

test(
  'custom Profile CLI discovers module options without activation during help',
  { timeout: 50000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'mini-harness-process-'));
    const home = join(root, 'home');
    const profile = join(home, 'profiles', 'independent');
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(profile, 'package.json'),
      JSON.stringify({ miniHarness: { profile: { bundles: [] } } }),
    );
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
            {
              id: 'group',
              name: 'cordis:group',
              group: true,
              config: [{ id: 'quiet', name: './quiet.mjs' }],
            },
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
  },
);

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
  await assert.rejects(
    execute(process.execPath, [resolve('dist/bin/mini-harness.js'), 'status'], {
      env: { ...process.env, MINI_HARNESS_HOME: join(root, 'home') },
    }),
    { code: 1 },
  );
});
