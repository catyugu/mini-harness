import { explicitFileReader, fileView } from '@mini-harness/file-access/api';
import { containsPath } from '@mini-harness/platform/paths';
import { ToolDenied, type ToolDefinition } from '@mini-harness/tools/api';
import test from 'node:test';
import { fileTools } from '../src/server/tools.ts';
import assert from 'node:assert/strict';

import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixture } from '../../../../test/support/api-fixture.ts';

test('explicit reads use native paths while searches and writes use the view with exclusions', async (t) => {
  const { app, root: directory } = await fixture(t);
  const root = realpathSync.native(directory);
  const cwd = join(root, 'project');
  const privateDir = join(root, 'private');
  const state = join(cwd, 'state');
  for (const dir of [cwd, privateDir, state]) mkdirSync(dir);
  writeFileSync(join(privateDir, 'secret.txt'), 'secret text');
  writeFileSync(join(state, 'secret.txt'), 'secret text');
  symlinkSync(privateDir, join(cwd, 'linked'), 'junction');
  writeFileSync(join(cwd, '.gitignore'), 'hidden.txt\n');
  writeFileSync(join(cwd, 'hidden.txt'), 'marked text');
  const access = app.runtime.ctx.harnessFileAccess;
  const workspace = fileView(access, cwd, {
    exclude: (path) => containsPath(state, path),
  });
  const binding = {
    cwd,
    access: () => ({ view: workspace, explicit: explicitFileReader(access, cwd) }),
    changed() {},
  };
  const execute = (name: keyof typeof fileTools, value: object, assertAllowed = () => {}) => {
    const tool: ToolDefinition = fileTools[name](binding);
    return tool.execute(value, {
      callId: 'test',
      signal: new AbortController().signal,
      assertAllowed,
      update() {},
      write() {},
    });
  };
  assert.match(
    JSON.stringify(await execute('write', { path: 'src/note.txt', content: 'good text' })),
    /wrote/i,
  );
  await execute('edit', { path: 'src/note.txt', edits: [{ oldText: 'good', newText: 'marked' }] });
  await assert.rejects(
    execute('edit', { path: 'src/note.txt', edits: [{ oldText: 'marked', newText: 'denied' }] }, () => {
      throw new ToolDenied('Access changed');
    }),
    ToolDenied,
  );
  assert.match(JSON.stringify(await execute('read', { path: 'src/note.txt' })), /marked text/);
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  writeFileSync(join(cwd, 'pixel.gif'), Buffer.from(gif, 'base64'));
  assert.deepEqual((await execute('read_image', { path: 'pixel.gif' })).content, [
    { type: 'image', mimeType: 'image/gif', data: gif },
  ]);
  await assert.rejects(execute('read', { path: 'pixel.gif' }), /Binary files/);
  await assert.rejects(execute('read_image', { path: 'src/note.txt' }), /Unsupported image format/);
  assert.match(
    JSON.stringify(await execute('grep', { path: '.', pattern: 'marked text', glob: '*.txt' })),
    /src\/note.txt/,
  );
  const found = await execute('find', { path: '.', pattern: '*.txt' });
  assert.deepEqual(found.content, [{ type: 'text', text: 'src/note.txt' }]);
  assert.deepEqual((await execute('find', { pattern: 'src' })).content, [{ type: 'text', text: 'src/' }]);
  for (const path of ['.', 'src', 'src/']) {
    await assert.rejects(execute('read', { path }), { code: 'invalid_input', message: /Use ls/ });
  }
  await assert.rejects(execute('read', { path: 'missing.txt' }), { code: 'ENOENT' });
  await assert.rejects(execute('read', { path: 'src/note.txt/child' }), { code: 'invalid_input' });
  assert.match(JSON.stringify(await execute('read', { path: 'linked/secret.txt' })), /secret text/);
  symlinkSync(join(cwd, 'src'), join(cwd, 'alias'), 'junction');
  assert.match(JSON.stringify(await execute('read', { path: 'alias/note.txt' })), /marked text/);
  assert.deepEqual((await execute('find', { path: '.', pattern: 'src/**/*.txt' })).content, found.content);
  assert.doesNotMatch(
    JSON.stringify(await execute('grep', { path: '.', pattern: 'marked text' })),
    /hidden\.txt/,
  );
  assert.deepEqual((await execute('ls', { path: privateDir })).content, [
    { type: 'text', text: 'secret.txt' },
  ]);
  for (const path of ['../private/secret.txt', 'state/secret.txt']) {
    assert.match(JSON.stringify(await execute('read', { path })), /secret text/);
  }
  await execute('write', { path: '../private/secret.txt', content: 'changed outside' });
  assert.equal(readFileSync(join(privateDir, 'secret.txt'), 'utf8'), 'changed outside');
  await execute('write', { path: 'linked/secret.txt', content: 'through the link' });
  assert.equal(readFileSync(join(privateDir, 'secret.txt'), 'utf8'), 'through the link');
  assert.match(
    JSON.stringify(await execute('grep', { path: 'linked/secret.txt', pattern: 'through' })),
    /through the link/,
  );
  assert.deepEqual((await execute('find', { path: privateDir, pattern: '*.txt' })).content, [
    { type: 'text', text: '../private/secret.txt' },
  ]);
  for (const name of ['write', 'edit'] as const) {
    const value =
      name === 'write'
        ? { path: 'state/secret.txt', content: 'changed' }
        : { path: 'state/secret.txt', edits: [{ oldText: 'secret', newText: 'changed' }] };
    await assert.rejects(execute(name, value), { message: /excluded from this view/ });
  }
  assert.equal(readFileSync(join(state, 'secret.txt'), 'utf8'), 'secret text');
});
