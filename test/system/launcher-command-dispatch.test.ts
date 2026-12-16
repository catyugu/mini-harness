import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tryLease } from '@mini-harness/platform/lease';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { waitUntil } from '../support/api-fixture.ts';
import { withStartupDiagnostics } from '../support/profile.ts';

const execute = promisify(execFile);

test(
  'launcher distinguishes inspection, concurrent instances and offline maintenance',
  { timeout: 90000 },
  async (t) => {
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
        assert.doesNotMatch(error.message, /Offline maintenance/);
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
    const webId = /Instance ([a-f0-9-]{36})/.exec(status)?.[1];
    assert.ok(webId);
    const record = join(home, 'instances', webId + '.json');
    const credential = readFileSync(record, 'utf8');
    const file = join(home, 'profiles', 'web', 'cordis.patch.yml');
    const before = readFileSync(file, 'utf8');
    assert.match(await run('web', '--help'), /--detached/);
    assert.match(await run('headless', '--help'), /--prompt <text>/);
    assert.match(await run('web', '--dump-config'), /core:web-server/);
    assert.match(await run('headless', '--dump-default-config'), /id: headless/);
    const custom = join(home, 'profiles', 'custom');
    mkdirSync(custom);
    writeFileSync(
      join(custom, 'package.json'),
      JSON.stringify({ miniHarness: { profile: { bundles: [] } } }),
    );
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
    assert.equal(readFileSync(record, 'utf8'), credential);
    assert.equal(await run('status'), status);
    assert.match(
      status,
      /^mini-harness is running \(Profile web, PID \d+\), Instance [a-f0-9-]{36} at \S+\n$/,
    );
    const pid = /PID (\d+)/.exec(status)?.[1];
    assert.ok(pid);
    assert.equal(await runningPid(), pid);
    await assert.rejects(run('status', '../bad-id'), /Invalid instance ID/);
    await assert.rejects(run('web', 'plugin', 'list'), /Offline maintenance/);
    await assert.rejects(run('web', '--from-default-profile', 'web', '--dump-config'), /Offline maintenance/);
    await assert.rejects(
      run('web', '--port', new URL(status.split(' at ')[1]!).port),
      /HTTP port is already in use/,
    );
    assert.equal(await run('status', webId), status);
    assert.equal(readFileSync(file, 'utf8'), before);
    const alias = join(root, 'alias');
    symlinkSync(home, alias, 'junction');
    const overlay = join(root, 'inspect.yml');
    writeFileSync(overlay, JSON.stringify([{ insert: [{ id: 'observe', name: './inspect.mjs' }] }]));
    writeFileSync(
      join(root, 'inspect.mjs'),
      `import { writeFileSync } from 'node:fs';
    import { runTool } from ${JSON.stringify(new URL('../../packages/tools/src/execution.js', import.meta.url).href)};
    export const inject = ['harnessTools'];
    export function apply(ctx) {
      ctx.on('harness/start', async () => {
        const tool = ctx.harnessTools.list().find(t => t.name === 'inspect');
        const result = await runTool(tool, 'inspect', { path:'runtime' });
        writeFileSync(${JSON.stringify(join(root, 'observed-'))} + process.pid, result.content[0].text);
      });
    }`,
    );
    // The two foreground processes keep stdin open. No model or provider is needed.
    const readers = [home, alias].map((dir) => {
      const task = execute(process.execPath, [cli, 'headless', '--cwd', cwd, '--patch', overlay], {
        env: { ...env, MINI_HARNESS_HOME: dir },
        timeout: 40000,
      });
      const done = task.then(
        () => 'success',
        (err: Error) => err.message,
      );
      return { child: task.child, done };
    });
    try {
      const all = await waitUntil(
        async () => {
          for (const reader of readers) if (reader.child.exitCode !== null) assert.fail(await reader.done);
          return run('status');
        },
        (report) =>
          readers.every(
            ({ child }) =>
              existsSync(join(root, 'observed-' + child.pid)) && report.includes('PID ' + child.pid + ')'),
          ),
      );
      const ids = readers.map(({ child }) => {
        const line = all
          .split('\n')
          .find((value) => value.includes('Profile headless, PID ' + child.pid + ')'));
        assert.ok(line);
        const id = /Instance ([a-f0-9-]{36})$/.exec(line)?.[1];
        assert.ok(id);
        const output = readFileSync(join(root, 'observed-' + child.pid), 'utf8');
        assert.match(output, /^@catyugu\/mini-harness@[^\s]+\nProfile: headless\nInstance: [a-f0-9-]{36}$/);
        assert.equal(output.split('Instance: ')[1], id);
        return id;
      });
      assert.equal(new Set([webId, ...ids]).size, 3);
      assert.equal(await run('status', webId), status);
      await assert.rejects(run('stop'), /Specify an instance ID/);
      await assert.rejects(
        execute(process.execPath, [cli, 'status'], { env: { ...env, MINI_HARNESS_HOME: cwd } }),
        { code: 1 },
      );
      assert.match(await run('stop', ids[0]!), /stopped/);
      assert.equal(await readers[0]!.done, 'success');
      assert.match(await run('status', ids[1]!), /Profile headless/);
      readers[1]!.child.kill('SIGKILL');
      await readers[1]!.done;
      assert.equal(await run('status'), status);
      assert.equal(existsSync(join(home, 'instances', ids[1] + '.json')), false);
    } finally {
      for (const reader of readers) reader.child.kill();
      await Promise.all(readers.map((r) => r.done));
    }
    assert.match(await run('stop'), /stopped/);
    await assert.rejects(run('status'), { code: 1 });
    // Hold a real maintenance command open, kill its writer, and verify admission reopens.
    const npmCli = join(root, 'hold.mjs');
    writeFileSync(npmCli, "process.stdout.write('writing'); process.stdin.resume();");
    const maintenance = execute(process.execPath, [cli, 'web', 'plugin', 'list'], {
      env: { ...env, MINI_HARNESS_NPM_CLI: npmCli },
      timeout: 30000,
    });
    const ended = maintenance.then(
      () => 'unexpected exit',
      (error: Error) => error.message,
    );
    try {
      await Promise.race([
        once(maintenance.child.stdout!, 'data'),
        ended.then((reason) => assert.fail(reason)),
      ]);
      await assert.rejects(run('web', '--port', '0'), /Home is busy/);
    } finally {
      maintenance.child.kill('SIGKILL');
      await ended;
    }
    assert.match(await run('web', '--from-default-profile', 'web', '--dump-config'), /core:web-server/);
  },
);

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
export const cli = {
  options: { message: { type: 'string', short: 'm', description: 'Message' } },
  validate() { appendFileSync(${JSON.stringify(imported)}, 'validated'); }
};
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
    process.stdin.once('data', () => ctx.harnessLaunch.shutdown());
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
    const launched = command(...prefix, ...appArgs);
    await Promise.race([
      once(launched.child.stdout!, 'data'),
      launched.then(() => assert.fail('Exited before shutdown')),
    ]);
    // Shutdown must close this generation even while a concurrent launcher owns admission.
    const gate = tryLease(join(home, '.admission.lock'));
    assert.ok(gate);
    try {
      launched.child.stdin!.end('shutdown');
      assert.equal(
        (await launched).stdout,
        JSON.stringify({ message: 'status', quiet: true, dynamic: true }) + '\n',
      );
    } finally {
      gate[Symbol.dispose]();
    }
    assert.match((await command('stop')).stdout, /not running/);
    assert.equal(readFileSync(applied, 'utf8'), 'entry');
    assert.equal(readFileSync(imported, 'utf8'), 'entryentryvalidated');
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

test(
  'port collisions fail promptly and release only the attempted registration',
  { timeout: 20000 },
  async (t) => {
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
  },
);
