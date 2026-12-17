import assert from 'node:assert/strict';
import test from 'node:test';
import { presentationParts } from '../src/index.ts';
import { prepareInput } from '../src/prepare.ts';

test('input preparation preserves user text, counted media and separately owned parts', () => {
  const data = Array.from({ length: 12 }, (_, index) => ({ name: 'item-' + index }));
  const prepared = prepareInput('  Write a report  ', [
    { key: 'documents', data, text: 'Use the documents', label: 'item-0', imageCount: 2 },
    { key: 'heading', data: { topic: 'Report' }, text: 'Scope the topic', imageCount: 1 },
  ]);
  assert.equal(prepared.text, 'Write a report\n\nUse the documents\n\nScope the topic');
  assert.equal(prepared.imageCount, 3);
  assert.equal(prepared.original.userText, 'Write a report');
  assert.equal(prepared.original.label, 'item-0');
  assert.deepEqual(presentationParts(prepared.original), { documents: data, heading: { topic: 'Report' } });
});

test('input rejects empty messages and invalid or duplicate contribution keys', () => {
  const part = { key: 'documents', data: null };
  assert.throws(() => prepareInput(''), /Invalid message/);
  assert.throws(() => prepareInput('a', [part, part]), /Invalid message contribution/);
  assert.throws(() => prepareInput('a', [{ key: 'label', data: '' }]), /Invalid message contribution/);
  assert.throws(() => prepareInput('a', [{ ...part, imageCount: -1 }]), /Invalid input image count/);
  assert.equal(prepareInput('', [{ ...part, text: 'Documents to review' }]).text, 'Documents to review');
});
