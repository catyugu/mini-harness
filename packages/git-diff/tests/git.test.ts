import { fileView } from '@mini-harness/file-access';
import test from 'node:test';
import assert from 'node:assert/strict';
import { realpathSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

import { GitInspection } from '../src/server/git.ts';

import { fixture } from '../../../test/support/api-fixture.ts';
test('Git inspection includes staged, unstaged and untracked files', async (t) => {
  const { paths, root, app } = await fixture(t);
  const access = app.runtime.ctx.harnessFileAccess;
  const processProvider = app.runtime.ctx.harnessProcess;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: paths.cwd, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  writeFileSync(join(paths.cwd, 'file.txt'), 'before\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  writeFileSync(join(paths.cwd, 'file.txt'), 'staged\n');
  git('add', '.');
  writeFileSync(join(paths.cwd, 'file.txt'), 'after\n');
  writeFileSync(join(paths.cwd, 'new.txt'), 'new\n');
  const cwd = realpathSync.native(paths.cwd);
  const inspection = new GitInspection(cwd, fileView(access, cwd), processProvider);
  const changes = await inspection.changes();
  assert.equal(
    changes.available,
    true,
    JSON.stringify({
      reason: changes.reason,
      workspace: paths.cwd,
      repository: git('rev-parse', '--show-toplevel').trim(),
    }),
  );
  assert.equal(changes.files.length, 2);
  const alias = join(root, 'workspace-alias');
  symlinkSync(paths.cwd, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(
    (await new GitInspection(alias, fileView(access, cwd), processProvider).changes()).available,
    true,
    'Directory aliases must resolve to the same repository root',
  );
  const diff = await inspection.diff('file.txt');
  assert.match(diff.content, /Staged/);
  assert.match(diff.content, /Working tree/);
  assert.match((await inspection.diff('new.txt')).content, /new/);
  writeFileSync(join(paths.cwd, 'file.txt'), 'modified change\n'.repeat(140000));
  const bounded = await inspection.diff('file.txt');
  assert.equal(bounded.truncated, true);
  assert.match(bounded.content, /\+modified change/);
  assert.ok(Buffer.byteLength(bounded.content) < 2 * 1024 * 1024);
  await assert.rejects(inspection.diff('../home/.credentials.yaml'));
  if (process.platform !== 'win32') {
    const outside = join(root, 'secret');
    writeFileSync(outside, 'outside');
    symlinkSync(outside, join(paths.cwd, 'link.txt'));
    git('add', '--', 'link.txt');
    // The target is outside the workspace, so git reports the link it staged.
    assert.match((await inspection.diff('link.txt')).content, /link\.txt/);
  }
});
