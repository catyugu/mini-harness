import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CredentialDocument } from '../src/credentials.ts';

test('credential updates isolate YAML aliases and redact parser diagnostics', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-credentials-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '.credentials.yaml');
  writeFileSync(
    file,
    `version: 1
records:
  llm-pi-ai/openai: &shared { kind: api-key, key: first-secret }
  llm-pi-ai/anthropic: *shared
`,
    { mode: 0o600 },
  );
  const document = new CredentialDocument(file);
  await document.modify('llm-pi-ai/openai', () => ({ kind: 'api-key', key: 'changed-secret' }));
  assert.deepEqual(new CredentialDocument(file).read('llm-pi-ai/anthropic'), {
    kind: 'api-key',
    key: 'first-secret',
  });
  writeFileSync(file, 'version: 1\nrecords: [must-not-appear-in-diagnostics\n');
  assert.throws(
    () => new CredentialDocument(file),
    (error: Error) =>
      /Invalid credential YAML/.test(error.message) &&
      !error.message.includes('must-not-appear-in-diagnostics'),
  );
});
