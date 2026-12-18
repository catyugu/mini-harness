import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, normalize } from 'node:path';
import { Type } from 'typebox';
import { DomainError } from '@mini-harness/operation-error';
import { shellIds, type ShellDialect } from '@mini-harness/terminal/shared';

export type Shells = ReturnType<typeof discoverShells>;

const windows = process.platform === 'win32';
const utf8 =
  '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding';
const cmdUtf8 = 'chcp 65001>nul';
const noProgress = "$ProgressPreference = 'SilentlyContinue'";
const powerShellSource = 'MINI_HARNESS_POWERSHELL_COMMAND';
const psCommand = `${utf8}; ${noProgress}; $source = $env:${powerShellSource}; Remove-Item Env:${powerShellSource}; & ([ScriptBlock]::Create($source)); if (-not $?) { exit 1 }`;
const encodedPowerShell = Buffer.from(psCommand, 'utf16le').toString('base64');

interface ShellDefinition {
  title: string;
  candidates: (string | undefined)[];
  command(source: string, env: NodeJS.ProcessEnv): string[];
  terminal: string[];
  windowsVerbatimArguments?: true;
}

function definitions(): Record<ShellDialect, ShellDefinition> {
  const { PATH, SystemRoot, ComSpec, ProgramFiles } = process.env;
  const path = (PATH ?? '').split(delimiter).map((directory) => directory.replace(/^"|"$/g, ''));
  const git = [ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter((root): root is string => Boolean(root))
    .map((root) => join(root, 'Git', 'bin'));
  const system = SystemRoot && join(SystemRoot, 'System32');
  const onPath = (name: string, directories = path) => directories.map((directory) => join(directory, name));
  const posix = (title: string, candidates: string[]): ShellDefinition => ({
    title,
    candidates,
    command: (source) => ['-c', source],
    terminal: ['-i'],
  });
  const powershell = (title: string, name: string): ShellDefinition => ({
    title,
    candidates: windows
      ? [...onPath(name + '.exe'), system && join(system, 'WindowsPowerShell', 'v1.0', name + '.exe')]
      : onPath(name),
    command(source, env) {
      env[powerShellSource] = source;
      return ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedPowerShell];
    },
    terminal: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', utf8],
  });

  const unixPaths = [...path, ...git];
  const bash = windows ? onPath('bash.exe', unixPaths) : onPath('bash');
  // System32's bash.exe launches WSL.
  const wslDirectory = system && normalize(system).toLowerCase() + '\\';

  return {
    sh: posix('POSIX Shell (sh)', windows ? onPath('sh.exe', unixPaths) : ['/bin/sh', ...onPath('sh')]),
    bash: posix(
      'Bash',
      windows && wslDirectory
        ? bash.filter((file) => !normalize(file).toLowerCase().startsWith(wslDirectory))
        : bash,
    ),
    zsh: posix('Zsh', windows ? [] : [...onPath('zsh'), '/bin/zsh']),
    pwsh: powershell('PowerShell 7', 'pwsh'),
    powershell: powershell('Windows PowerShell', 'powershell'),
    cmd: {
      title: 'Command Prompt (CMD)',
      candidates: windows ? [ComSpec, system && join(system, 'cmd.exe'), ...onPath('cmd.exe')] : [],
      command: (source) => ['/d', '/s', '/c', '"' + cmdUtf8 + ' && ' + source + '"'],
      terminal: ['/d', '/k', cmdUtf8],
      windowsVerbatimArguments: true,
    },
  };
}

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

export function discoverShells(
  setting: ShellDialect | undefined,
  configured: Partial<Record<ShellDialect, string>> = {},
) {
  const launchers = definitions();
  const catalog = shellIds.map((id) => {
    const { candidates, ...launcher } = launchers[id];
    const override = configured[id];
    return { id, ...launcher, file: findExecutable(override ? [override] : candidates) };
  });
  const native = windows ? 'cmd' : 'sh';
  const defaultId = setting ?? native;
  return {
    defaultTitle: launchers[defaultId].title,
    available: catalog.filter(({ file }) => file).map(({ id }) => id),
    info: () =>
      catalog
        .filter(({ id, file }) => file || configured[id] || id === setting)
        .map(({ id, title, file }) => ({ id, title, native: id === native, executable: file })),
    select(id = defaultId) {
      const shell = catalog.find((entry) => entry.id === id);
      if (!shell?.file)
        throw new DomainError('unavailable', launchers[id].title + ' is unavailable on this host');
      return { ...shell, file: shell.file };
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
  if (windows) env.PYTHONIOENCODING = 'utf-8';
  return env;
}
