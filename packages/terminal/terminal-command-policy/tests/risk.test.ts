import assert from 'node:assert/strict';
import test from 'node:test';
import { dangerousCommand } from '../src/index.ts';
import type { ShellDialect } from '@mini-harness/terminal/shared';
test('danger detection recognizes literal commands and options rather than text', () => {
  const cases: [ShellDialect, string, boolean][] = [
    ['sh', 'echo reboot', false],
    ['sh', 'rg "rm -rf" src', false],
    ['sh', 'git log --grep="shutdown"', false],
    ['sh', 'git clean -nfd', false],
    ['sh', 'git clean --exclude -f', false],
    ['sh', 'git reset --help', false],
    ['sh', 'rm -- -rf', false],
    ['sh', 'echo "hello; rm -rf build"', false],
    ['sh', 'echo ok # rm -rf build', false],
    ['sh', 'cat <<EOF\nrm -rf build\nEOF', false],
    ['sh', 'rm -rf build', true],
    ['sh', 'cd src && git reset --hard', true],
    ['sh', 'git -C repo clean -fd', true],
    ['sh', 'git push --force-with-lease', true],
    ['sh', 'git push --dry-run --force', false],
    ['sh', 'git push origin :refs/heads/old', true],
    ['cmd', 'echo reboot', false],
    ['cmd', 'echo "ok & rd /s build"', false],
    ['cmd', 'echo ok ^& rd /s build', false],
    ['cmd', 'shutdown /a', false],
    ['cmd', 'RMDIR /S /Q build', true],
    ['cmd', 'cd src && git.exe reset --hard', true],
    ['pwsh', "Write-Output 'Remove-Item -Recurse build'", false],
    ['pwsh', 'Get-Location; Remove-Item -Recurse build', true],
    ['cmd', 'powershell -NoProfile -Command "Remove-Item -Recurse build"', true],
  ];
  for (const [dialect, command, risky] of cases)
    assert.equal(Boolean(dangerousCommand(command, dialect)), risky, command);
});
