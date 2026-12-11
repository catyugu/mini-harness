import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { protectLocal, readLocalSecret, writeLocalSecret } from '@mini-harness/platform/local-secret';

const windows = process.platform === 'win32';
const execute = promisify(execFile);

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  const port = address.port;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

test(
  'Windows data protection round-trips and reports timeout and refusal separately',
  { skip: !windows, timeout: 60000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'mini-harness-secret-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const file = join(root, 'instance-credential.json');
    await writeLocalSecret(file, 'stored value');
    assert.equal(await readLocalSecret(file), 'stored value');
    assert.doesNotMatch(readFileSync(file, 'utf8'), /unprotected:/);
    await assert.rejects(
      protectLocal('Protect', Buffer.from('stored value'), 1),
      /Windows Protect timed out after 1 ms \(ETIMEDOUT\)/,
    );
    writeFileSync(file, JSON.stringify(Buffer.from('not a protected blob').toString('base64')));
    await assert.rejects(readLocalSecret(file), /Windows Unprotect exited with status 1: .*Unprotect/);
  },
);

test(
  'a server starts and answers status and stop without Windows data protection',
  { skip: !windows, timeout: 60000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'mini-harness-unprotected-'));
    const home = join(root, 'home');
    const cwd = join(root, 'work');
    const emptyPath = join(root, 'no-protection');
    mkdirSync(home, { mode: 0o700 });
    mkdirSync(cwd);
    mkdirSync(emptyPath);
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const cli = resolve('dist/bin/mini-harness.js');
    const env = { ...process.env, MINI_HARNESS_HOME: home, PATH: emptyPath };
    const command = (...args: string[]) => execute(process.execPath, [cli, ...args], { env, timeout: 30000 });
    try {
      await command('--detached', '--cwd', cwd, '--port', String(await unusedPort()));
      const log = readFileSync(join(home, 'server.log'), 'utf8');
      assert.match(log, /Windows data protection is unavailable/);
      assert.equal(log.match(/Storing /g)?.length, 1);
      for (const file of ['instance-control.json', 'instance-credential.json'])
        assert.match(readFileSync(join(home, file), 'utf8'), /^"unprotected:/);
      assert.match((await command('status')).stdout, /#token=[a-f0-9]{64}/);
      assert.match((await command('stop')).stdout, /stopped/);
    } finally {
      await command('stop').catch(() => {});
    }
  },
);
