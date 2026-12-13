import { explicitFileReader, fileView } from '@mini-harness/file-access';
import { ToolDenied, type ToolDefinition } from '@mini-harness/tools';
import test from 'node:test';
import { fileTools } from '../src/server/tools.ts';
import assert from 'node:assert/strict';

import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixture } from '../../../../test/support/api-fixture.ts';

test('explicit reads use native paths while searches and writes use the view', async (t) => {
  const { app, root: directory } = await fixture(t);
  const root = realpathSync.native(directory);
  const cwd = join(root, 'project');
  const privateDir = join(root, 'private');
  for (const dir of [cwd, privateDir]) mkdirSync(dir);
  writeFileSync(join(privateDir, 'secret.txt'), 'secret text');
  symlinkSync(privateDir, join(cwd, 'linked'), 'junction');
  writeFileSync(join(cwd, '.gitignore'), 'hidden.txt\n');
  writeFileSync(join(cwd, 'hidden.txt'), 'marked text');
  const access = app.runtime.ctx.harnessFileAccess;
  const workspace = fileView(access, cwd);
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
  writeFileSync(join(cwd, 'src/search.log'), 'before\n[a] FIRST\n[a] second\nafter\nlast');
  assert.deepEqual(
    (await execute('grep', { pattern: '[a]', literal: true, glob: 'src/*.log', context: 1, limit: 2 })).content,
    [{ type: 'text', text: 'src/search.log-1: before\nsrc/search.log:2: [a] FIRST\nsrc/search.log:3: [a] second\nsrc/search.log-4: after\n[Results limited]' }],
  );
  assert.deepEqual(
    (await execute('grep', { path: 'src/search.log', pattern: 'first { path: '.', pattern: '*.txt' });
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
  assert.match(JSON.stringify(await execute('read', { path: '../private/secret.txt' })), /secret text/);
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
});
, ignoreCase: true })).content,
    [{ type: 'text', text: 'search.log:2: [a] FIRST' }],
  );
  assert.deepEqual(
    (await execute('grep', { path: 'src/search.log', pattern: 'first { path: '.', pattern: '*.txt' });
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
  assert.match(JSON.stringify(await execute('read', { path: '../private/secret.txt' })), /secret text/);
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
});
 })).content,
    [{ type: 'text', text: 'No matches found' }],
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
  assert.match(JSON.stringify(await execute('read', { path: '../private/secret.txt' })), /secret text/);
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
});
