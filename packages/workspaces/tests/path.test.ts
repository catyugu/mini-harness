import assert from 'node:assert/strict';
import test from 'node:test';
import { isCanonicalWorkspacePath, normalizeWorkspacePath } from '../src/shared/path.ts';

test('workspace path identity is lexical and retains unresolved parent components', () => {
  const cases: [string, string][] = [
    ['src//./main.ts', 'src/main.ts'],
    ['./src/../src/main.ts', 'src/main.ts'],
    ['docs/../', '.'],
    ['docs/../../file', '../file'],
    ['../../docs/../file', '../../file'],
    ['My%20File', 'My%20File'],
    ['dir\\file', 'dir\\file'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(normalizeWorkspacePath(input), expected);
    assert.ok(isCanonicalWorkspacePath(expected));
  }
  assert.equal(isCanonicalWorkspacePath('./src/main.ts'), false);
  assert.equal(isCanonicalWorkspacePath('/src/main.ts'), false);
  assert.throws(() => normalizeWorkspacePath('/src/main.ts'), /workspace-relative/);
});
