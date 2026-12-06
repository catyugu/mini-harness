import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, normalize } from 'node:path';
import { Type } from 'typebox';
import { DomainError } from '@mini-harness/platform/errors';
import type { ProcessCommand, ProcessLaunch } from '@mini-harness/process/api';
import {
  defaultShell,
  shellIds,
  type ShellDialect,
  type ShellInfo,
  type ShellSetting,
} from '../shared/dialects.ts';

/** A resolved interpreter: its executable and the way it starts a command or terminal. */
interface ResolvedShell {
  id: ShellDialect;
  file: string;
  command(source: string, cwd: string, env: NodeJS.ProcessEnv): ProcessCommand;
  terminal(cwd: string, env: NodeJS.ProcessEnv): ProcessLaunch;
}

export type Shells = ReturnType<typeof discoverShells>;

const windows = process.platform === 'win32';
const nativeDefault: ShellDialect = windows ? 'cmd' : 'sh';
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

/** One interpreter: how to find it, and how to start a command or a terminal with it. */
interface ShellDefinition {
  title: string;
  /** Absolute candidates in priority order; a missing entry means the interpreter is unsupported. */
  executables(): (string | undefined)[];
  command(source: string, env: NodeJS.ProcessEnv): string[];
  terminal: string[];
  windowsVerbatimArguments?: true;
}

function systemDirectory() {
  return process.env.SystemRoot ? join(process.env.SystemRoot, 'System32') : undefined;
}

function pathDirectories() {
  return (process.env.PATH ?? '')
    .split(delimiter)
    .map((directory) => directory.replace(/^"|"$/g, ''))
    .filter(Boolean);
}

/** Git for Windows ships Bash outside PATH, which "Git Bash" users rely on. */
function gitDirectories() {
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter((root): root is string => Boolean(root))
    .map((root) => join(root, 'Git', 'bin'));
}

function onPath(name: string, extraDirectories: string[] = []) {
  return [...pathDirectories(), ...extraDirectories].map((directory) => join(directory, name));
}

function powerShell(title: string, name: string): ShellDefinition {
  return {
    title,
    executables: () => {
      if (!windows) return onPath(name);
      const directory = systemDirectory();
      return [
        ...onPath(name + '.exe'),
        directory ? join(directory, 'WindowsPowerShell', 'v1.0', name + '.exe') : undefined,
      ];
    },
    command: powershellArgs,
    terminal: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', utf8],
  };
}

/** The single definition set: adding an interpreter means adding one entry here. */
const definitions: Record<ShellDialect, ShellDefinition> = {
  sh: {
    title: 'POSIX Shell (sh)',
    executables: () => (windows ? onPath('sh.exe', gitDirectories()) : ['/bin/sh', ...onPath('sh')]),
    command: (source) => ['-c', source],
    terminal: ['-i'],
  },
  bash: {
    title: 'Bash',
    executables: () => {
      if (!windows) return onPath('bash');
      // System32's bash.exe launches WSL instead of running Bash itself.
      const directory = systemDirectory()?.toLowerCase();
      return onPath('bash.exe', gitDirectories()).filter(
        (file) =>
          !directory ||
          !normalize(file)
            .toLowerCase()
            .startsWith(directory + '\\'),
      );
    },
    command: (source) => ['-c', source],
    terminal: ['-i'],
  },
  pwsh: powerShell('PowerShell 7', 'pwsh'),
  powershell: powerShell('Windows PowerShell', 'powershell'),
  cmd: {
    title: 'Command Prompt (CMD)',
    executables: () => {
      if (!windows) return [];
      const directory = systemDirectory();
      return [process.env.ComSpec, directory ? join(directory, 'cmd.exe') : undefined, ...onPath('cmd.exe')];
    },
    command: (source) => ['/d', '/s', '/c', '"' + cmdUtf8 + ' && ' + source + '"'],
    terminal: ['/d', '/k', cmdUtf8],
    windowsVerbatimArguments: true,
  },
};

function findExecutable(candidates: (string | undefined)[]) {
  for (const candidate of candidates) {
    if (!candidate || !isAbsolute(candidate)) continue;
    const file = normalize(candidate);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(code)) throw error;
    }
  }
}

/**
 * Resolve the interpreters on this host. An explicit executable is authoritative:
 * a configured path that is missing makes that interpreter unavailable instead of
 * falling back to a different one.
 */
export function discoverShells(
  setting: ShellSetting,
  configured: Partial<Record<ShellDialect, string>> = {},
) {
  const resolved = new Map<ShellDialect, ResolvedShell>();
  const catalog: ShellInfo[] = [];
  for (const id of shellIds) {
    const definition = definitions[id];
    const { title } = definition;
    const override = configured[id];
    const file = findExecutable(override ? [override] : definition.executables());
    catalog.push({ id, title, executable: file });
    if (!file) continue;
    resolved.set(id, {
      id,
      file,
      command(source, cwd, env) {
        return {
          file,
          args: definition.command(source, env),
          cwd,
          env,
          windowsVerbatimArguments: definition.windowsVerbatimArguments,
        };
      },
      terminal(cwd, env) {
        return { file, args: definition.terminal, cwd, env };
      },
    });
  }
  const defaultId = setting === defaultShell ? nativeDefault : setting;
  return {
    catalog,
    available: [...resolved.keys()],
    defaultTitle: definitions[defaultId].title,
    select(id = defaultId) {
      const shell = resolved.get(id);
      if (!shell)
        throw new DomainError('unavailable', definitions[id].title + ' is unavailable on this host');
      return shell;
    },
  };
}

export function shellArgument(available: readonly ShellDialect[]) {
  return Type.Optional(
    Type.Enum([...available], {
      type: 'string',
      description: 'Installed interpreters: ' + available.join(', '),
    }),
  );
}

export function shellEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.MINI_HARNESS_ATTACHMENTS;
  if (windows) env.PYTHONIOENCODING = 'utf-8';
  return env;
}
