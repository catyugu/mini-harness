import { Type } from 'typebox';
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, normalize } from 'node:path';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessCommand, TerminalCommand } from '@mini-harness/process/api';
import { defaultShell, shellDialects, shellIds, type ShellDialect } from '../shared/dialects.ts';

export const shellChoice = (ids: readonly ShellDialect[], description?: string) =>
  Type.Union(
    ids.map((id) => Type.Literal(id)),
    description ? { description } : undefined,
  );

export function shellArgument(available: readonly ShellDialect[]) {
  return Type.Optional(shellChoice(shellIds, 'Available interpreters: ' + available.join(', ')));
}

const windows = process.platform === 'win32';
const nativeDefault = windows ? 'cmd' : 'sh';
const utf8 =
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding';
const cmdUtf8 = 'chcp 65001>nul';
const powerShellSource = 'MINI_HARNESS_POWERSHELL_COMMAND';
const psCommand = `${utf8}; $source = $env:${powerShellSource}; Remove-Item Env:${powerShellSource}; & ([ScriptBlock]::Create($source)); if (-not $?) { exit 1 }`;
const encodedPowerShell = Buffer.from(psCommand, 'utf16le').toString('base64');

function powershellArgs(command: string, env: NodeJS.ProcessEnv): string[] {
  env[powerShellSource] = command;
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedPowerShell];
}

type Dialect = {
  command(source: string, env: NodeJS.ProcessEnv): string[];
  terminal: string[];
  windowsVerbatimArguments?: true;
};
const powerShell: Dialect = {
  command: powershellArgs,
  terminal: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', utf8],
};
const dialects: Record<ShellDialect, Dialect> = {
  sh: { command: (source) => ['-c', source], terminal: ['-i'] },
  bash: { command: (source) => ['-c', source], terminal: ['-i'] },
  pwsh: powerShell,
  powershell: powerShell,
  cmd: {
    command: (source) => ['/d', '/s', '/c', '"' + cmdUtf8 + ' && ' + source + '"'],
    terminal: ['/d', '/k', cmdUtf8],
    windowsVerbatimArguments: true,
  },
};

function isExecutable(file: string) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch (error) {
    if (
      ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')
    )
      return false;
    throw error;
  }
}

function findShell(id: ShellDialect): string | undefined {
  const root = process.env.SystemRoot;
  const system = root && join(root, 'System32');
  const name = id + (windows ? '.exe' : '');
  const preferred =
    id === 'sh' && !windows ? '/bin/sh' : id === 'cmd' && windows ? process.env.ComSpec : undefined;
  const systemPath =
    system && id === 'powershell'
      ? join(system, 'WindowsPowerShell', 'v1.0', name)
      : system && id === 'cmd'
        ? join(system, name)
        : undefined;
  const paths = process.env.PATH?.split(delimiter) ?? [];
  if (windows && (id === 'bash' || id === 'sh')) {
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (root) paths.push(join(root, 'Git', 'bin'));
    }
  }
  for (const candidate of [
    preferred,
    ...paths.map((path) => join(path.replace(/^"|"$/g, ''), name)),
    systemPath,
  ]) {
    if (!candidate || !isAbsolute(candidate)) continue;
    const path = normalize(candidate);
    // The Windows System32 bash.exe is a WSL launcher, not a standalone Bash.
    if (windows && id === 'bash' && system && path.toLowerCase() === join(system, name).toLowerCase())
      continue;
    if (isExecutable(path)) return path;
  }
}

export function discoverShells(setting: ShellDialect | typeof defaultShell) {
  const files = new Map<ShellDialect, string>();
  for (const id of shellIds) {
    const file = findShell(id);
    if (file) files.set(id, file);
  }
  const available = [...files.keys()];
  const defaultId = setting === defaultShell ? nativeDefault : setting;
  function select(id = defaultId) {
    const file = files.get(id);
    if (!file) throw new DomainError('unavailable', shellDialects[id] + ' is unavailable on this host');
    const dialect = dialects[id];
    return {
      id,
      file,
      command(source: string, cwd: string, env: NodeJS.ProcessEnv): ProcessCommand {
        return {
          file,
          args: dialect.command(source, env),
          cwd,
          env,
          windowsVerbatimArguments: dialect.windowsVerbatimArguments,
        };
      },
      terminal(cwd: string, env: NodeJS.ProcessEnv): TerminalCommand {
        return { file, args: dialect.terminal, cwd, env };
      },
    };
  }
  return { available, defaultId, select };
}

export function shellEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.MINI_HARNESS_ATTACHMENTS;
  if (windows) env.PYTHONIOENCODING = 'utf-8';
  return env;
}
