import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { discoverShells } from '../src/server/dialects.ts';
import { shellIds } from '../src/shared/dialects.ts';

test('configured executables take precedence and a missing path disables its interpreter', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mini-harness-shells-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  const missing = join(cwd, 'missing');
  const native = process.platform === 'win32' ? 'cmd' : 'sh';
  const configured = Object.fromEntries(
    shellIds.map((id) => [id, id === 'bash' ? process.execPath : missing]),
  );
  const shells = discoverShells('auto', configured);
  assert.deepEqual(shells.available, ['bash']);
  const unavailable = shells.catalog.find(({ id }) => id === native);
  assert.ok(unavailable);
  assert.equal(unavailable.executable, undefined);
  assert.throws(() => shells.select(), /is unavailable/);
  const file = normalize(process.execPath);
  assert.equal(shells.catalog.find(({ id }) => id === 'bash')?.executable, file);
  const bash = shells.select('bash');
  assert.equal(bash.command('echo test', cwd, {}).file, file);
  assert.equal(bash.terminal(cwd, {}).file, file);
});
