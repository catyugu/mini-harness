import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareInput } from '../src/prepare.ts';

test('attachments enforce encoding, format and byte limits without creating files', () => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPUCIhigAEmBiSAmwMAKdYA2gR3lpgAAAAASUVORK5CYII=';
  const gif = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const prepared = prepareInput('', [
    { name: 'one.png', mimeType: 'application/octet-stream', data: png },
    { name: 'notes.md', mimeType: 'text/plain', data: Buffer.from('An attached note').toString('base64') },
    { name: 'two.gif', mimeType: 'image/png', data: gif },
  ]);
  assert.equal(prepared.original.userText, '');
  assert.deepEqual(prepared.images, [
    { type: 'image', mimeType: 'image/png', data: png },
    { type: 'image', mimeType: 'image/gif', data: gif },
  ]);
  assert.deepEqual(
    prepared.original.attachments.map(({ mimeType }) => mimeType),
    ['image/png', 'text/plain', 'image/gif'],
  );
  assert.doesNotMatch(prepared.text, /An attached note/);
  let previous = -1;
  for (const { name, id } of prepared.original.attachments) {
    const position = prepared.text.indexOf(name);
    assert.ok(position > previous);
    assert.ok(prepared.text.indexOf(id, position) > position);
    previous = position;
  }
  assert.throws(
    () => prepareInput('a', [{ name: 'fake.png', mimeType: 'image/png', data: 'eA==' }]),
    /Invalid image/,
  );
  assert.throws(
    () => prepareInput('a', [{ name: 'b', mimeType: 'text/plain', data: '!!!' }]),
    /Invalid attachment/,
  );
  const binary = prepareInput('a', [
    { name: 'b.pdf', mimeType: 'application/pdf', data: Buffer.from([0, 1, 2]).toString('base64') },
  ]);
  assert.match(binary.text, /b\.pdf/);
  const [file] = binary.files;
  assert.ok(file);
  assert.deepEqual(file.bytes, Buffer.from([0, 1, 2]));
  assert.throws(() => prepareInput('a', new Array(9).fill({})), /eight/);
});
