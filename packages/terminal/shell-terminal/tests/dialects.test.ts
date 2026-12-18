import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { discoverShells } from '../src/dialects.ts';
import { shellIds } from '@mini-harness/terminal/shared';

test('configured executables take precedence and a missing path disables its interpreter', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'mini-harness-shells-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  const missing = join(cwd, 'missing');
  const configured = Object.fromEntries(
    shellIds.map((id) => [id, id === 'bash' ? process.execPath : missing]),
  );
  const shells = discoverShells(undefined, configured);
  assert.deepEqual(shells.available, ['bash']);
  const options = shells.info();
  assert.deepEqual(
    options.map(({ id }) => id),
    shellIds,
  );
  assert.equal(options.find((shell) => shell.native)?.id, process.platform === 'win32' ? 'cmd' : 'sh');
  assert.deepEqual(
    options.filter(({ executable }) => executable).map(({ id }) => id),
    ['bash'],
  );
  assert.throws(() => shells.select(), /is unavailable/);
  const file = normalize(process.execPath);
  assert.equal(options.find(({ id }) => id === 'bash')?.executable, file);
  assert.equal(shells.select('bash').file, file);
});
