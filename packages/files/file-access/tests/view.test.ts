import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileView } from '../src/index.ts';

test('failed or superseded atomic writes preserve the existing file and remove the temporary file', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mini-harness-atomic-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'edit.txt');
  writeFileSync(file, 'original');
  const view = fileView(fs, root);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(view.writeFile('edit.txt', 'replacement', false, cancelled.signal), {
    name: 'AbortError',
  });
  assert.equal((await view.readFile('edit.txt')).toString(), 'original');
  const probe = await fs.open(file);
  const handles: { writeFile: typeof probe.writeFile } = Object.getPrototypeOf(probe);
  await probe.close();
  const realWrite = handles.writeFile;
  const partial = t.mock.method(handles, 'writeFile', async function (this: typeof probe) {
    await realWrite.call(this, 'partial write');
    throw new Error('Simulated write failure');
  });
  await assert.rejects(view.writeFile('edit.txt', 'replacement'), /Simulated write failure/);
  partial.mock.restore();
  assert.equal((await view.readFile('edit.txt')).toString(), 'original');
  const replacement = t.mock.method(handles, 'writeFile', async function (this: typeof probe) {
    await realWrite.call(this, 'finished temp file');
    rmSync(file);
    writeFileSync(file, 'new target');
  });
  await assert.rejects(view.writeFile('edit.txt', 'replacement'), /changed during write/);
  replacement.mock.restore();
  assert.equal((await view.readFile('edit.txt')).toString(), 'new target');
  assert.deepEqual(
    (await view.entries()).map(({ name }) => name),
    ['edit.txt'],
  );
});

test('file views write binary data and stream past workspace preview limits', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mini-harness-binary-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const view = fileView(fs, root);
  const content = Buffer.alloc(16 * 1024 * 1024 + 8, 0xff);
  await view.writeFile('data.bin', content);
  assert.deepEqual(await view.readFile('data.bin'), content);
  const chunks: Uint8Array[] = [];
  for await (const chunk of view.chunks('data.bin')) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), content);
});

test('absolute paths outside the base directory are accepted', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mini-harness-view-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, 'workspace');
  const elsewhere = join(root, 'elsewhere');
  for (const dir of [base, elsewhere]) mkdirSync(dir);
  writeFileSync(join(elsewhere, 'note.txt'), 'outside text');
  const view = fileView(fs, base);
  assert.equal((await view.readFile(join(elsewhere, 'note.txt'))).toString(), 'outside text');
  assert.equal((await view.readFile('../elsewhere/note.txt')).toString(), 'outside text');
  await view.writeFile(join(elsewhere, 'created.txt'), 'created outside');
  assert.equal(await fs.readFile(join(elsewhere, 'created.txt'), 'utf8'), 'created outside');
  await view.writeFile('../elsewhere/note.txt', 'rewritten outside', false);
  assert.equal((await view.readFile(join(elsewhere, 'note.txt'))).toString(), 'rewritten outside');
  assert.deepEqual(await view.entries(elsewhere), [
    { name: 'created.txt', directory: false },
    { name: 'note.txt', directory: false },
  ]);
  assert.deepEqual(await view.entries(), []);
});
