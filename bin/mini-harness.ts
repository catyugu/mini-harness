#!/usr/bin/env node
import { controlInstance, detachProfile, maintain, serve } from '@mini-harness/host';
import {
  cliModules,
  ensureProfile,
  hostPlacement,
  inspectProfile,
  createTemplateProfile,
  manageProfilePackages,
  type CliDeclaration,
  type CliValues,
} from '@mini-harness/profile';
import {
  checkRequiredDeclarations,
  exportProfile,
  isProfileName,
  profileSchema,
} from '@mini-harness/cordis-include';
import { readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import spawn, { SubprocessError, type Options } from 'nano-spawn';
import { constants } from 'node:os';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { getPaths, ensurePaths } from '@mini-harness/environment';

const executable = fileURLToPath(import.meta.url);
const launcherHelp = `mini-harness — minimal native agent harness

Usage:
  mini-harness <profile> [launcher-options] [plugin-options]
  mini-harness <profile> plugin add <package | ./archive.tgz | link:./directory>
  mini-harness <profile> plugin remove <package>
  mini-harness <profile> plugin <pnpm-args...>
  mini-harness status [instance-id]
  mini-harness stop [instance-id]       Omit the ID only when at most one instance is running
  mini-harness --help | --version | --dump-config-schema

Launcher options:
  --from-default-profile <name>    Create a new Profile from a template, or preview it with a dump
  --init-only                      Create the Profile without starting it (requires --from-default-profile)
  --replace-profile <name>         Replace the selected Profile with a template and start it
  --patch <path>                   Apply an extra YAML overlay (repeatable)
  --dump-config                    Print the composed configuration without mounting
  --dump-default-config            Print configuration without user or extra overlays
  --cwd <path>                     Select the workspace
  -h, --help                       Show help

Launcher options must precede plugin options. Use -- to explicitly hand off arguments.
Profiles: ~/.mini-harness/profiles/<name> (or MINI_HARNESS_HOME)
`;

type Selection = { profile: string; cwd: string; patches: string[]; template?: string };
type Invocation =
  | { kind: 'global'; action: 'help' | 'version' | 'schema' }
  | { kind: 'control'; operation: 'status' | 'stop'; id?: string }
  | { kind: 'plugin'; profile: string; args: string[] }
  | (Selection &
      (
        | { kind: 'dump'; defaults: boolean }
        | { kind: 'init'; template: string }
        | { kind: 'launch'; args: string[]; replace: boolean }
      ));

const globals = new Map<string, 'help' | 'version' | 'schema'>([
  ['--help', 'help'],
  ['-h', 'help'],
  ['--version', 'version'],
  ['-V', 'version'],
  ['--dump-config-schema', 'schema'],
]);
const launcherOptions = new Set([
  'cwd',
  'patch',
  'from-default-profile',
  'replace-profile',
  'init-only',
  'dump-config',
  'dump-default-config',
]);
const reserved = new Set([...launcherOptions, 'help', 'version', 'dump-config-schema', 'profile']);

function usage(message: string): never {
  throw new Error(message + '\nUsage: mini-harness <profile> [options] (see --help)');
}

function parse(argv: string[]): Invocation {
  const [profile, ...rest] = argv;
  if (profile === undefined) return { kind: 'global', action: 'help' };
  const action = globals.get(profile);
  if (action || profile === 'status' || profile === 'stop') {
    if (rest.length > (action ? 0 : 1)) usage('Unexpected arguments after ' + profile);
    if (action) return { kind: 'global', action };
    return {
      kind: 'control',
      operation: profile as 'status' | 'stop',
      ...(rest[0] === undefined ? {} : { id: rest[0] }),
    };
  }
  if (profile.startsWith('-') || profile === 'plugin') usage('An explicit Profile is required');
  if (!isProfileName(profile)) usage('Invalid Profile name: ' + profile);
  if (rest[0] === 'plugin') {
    const args = rest.slice(1);
    if (!args.length) usage('Profile plugin requires pnpm arguments');
    return { kind: 'plugin', profile, args };
  }
  const selection: Selection = { profile, cwd: process.cwd(), patches: [] };
  const seen = new Set<string>();
  let defaults: boolean | undefined;
  let i = 0;
  for (; i < rest.length; i++) {
    const flag = rest[i]!;
    if (flag === '--') {
      i++;
      break;
    }
    const option = flag.startsWith('--') ? flag.slice(2) : '';
    if (!launcherOptions.has(option)) break;
    if (option !== 'patch' && seen.has(option)) usage('Repeated option: ' + flag);
    seen.add(option);
    if (option === 'init-only') continue;
    if (option === 'dump-config' || option === 'dump-default-config') {
      if (defaults !== undefined) usage('Specify one dump mode');
      defaults = option === 'dump-default-config';
      continue;
    }
    const value = rest[++i];
    if (!value || value.startsWith('-')) usage(flag + ' requires a value');
    if (option === 'cwd') selection.cwd = resolve(value);
    else if (option === 'patch') selection.patches.push(resolve(value));
    else {
      if (selection.template !== undefined) usage('Specify one Profile template');
      selection.template = value;
    }
  }
  const args = rest.slice(i);
  const replace = seen.has('replace-profile');
  if (seen.has('init-only')) {
    if (replace || !selection.template || defaults !== undefined || args.length || selection.patches.length)
      usage('--init-only requires --from-default-profile without dump, patches or plugin arguments');
    return { ...selection, kind: 'init', template: selection.template };
  }
  if (defaults !== undefined) {
    if (replace || args.length || (defaults && selection.patches.length))
      usage('Conflicting dump options or application arguments');
    return { ...selection, kind: 'dump', defaults };
  }
  return { ...selection, kind: 'launch', args, replace };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function preflight(
  selection: Extract<Invocation, { kind: 'launch' }>,
  paths: ReturnType<typeof getPaths>,
) {
  const { profile, patches, template, args } = selection;
  const inspected = inspectProfile(profile, paths, patches, false, template, selection.replace);
  const options: Record<string, CliDeclaration['options'][string]> = {
    help: { type: 'boolean', short: 'h', description: 'Show help' },
  };
  const owners = new Map<string, string>();
  const aliases = new Map([
    ['h', 'launcher'],
    ['V', 'launcher'],
  ]);
  const declarations: CliDeclaration[] = [];
  for await (const { url, cli } of cliModules(inspected)) {
    const invalid = () => new Error('Invalid CLI declaration: ' + url);
    if (
      !record(cli) ||
      !record(cli.options) ||
      (cli.validate !== undefined && typeof cli.validate !== 'function')
    )
      throw invalid();
    for (const [name, option] of Object.entries(cli.options)) {
      if (
        !/^[a-z][a-z0-9-]*$/.test(name) ||
        !record(option) ||
        Object.keys(option).some((key) => !['type', 'description', 'short', 'value'].includes(key)) ||
        (option.type !== 'string' && option.type !== 'boolean') ||
        typeof option.description !== 'string' ||
        !option.description.trim() ||
        (option.short !== undefined &&
          (typeof option.short !== 'string' || !/^[a-zA-Z]$/.test(option.short))) ||
        (option.value !== undefined && (typeof option.value !== 'string' || option.type !== 'string')) ||
        (name === 'detached' && option.type !== 'boolean')
      )
        throw invalid();
      const owner = reserved.has(name) ? 'launcher' : owners.get(name);
      if (owner) throw new Error('Conflicting CLI option --' + name + ': ' + owner + ', ' + url);
      if (typeof option.short === 'string') {
        const previous = aliases.get(option.short);
        if (previous)
          throw new Error('Conflicting CLI alias -' + option.short + ': ' + previous + ', ' + url);
        aliases.set(option.short, url);
      }
      owners.set(name, url);
      options[name] = option as CliDeclaration['options'][string];
    }
    declarations.push(cli as unknown as CliDeclaration);
  }
  const grammar = Object.fromEntries(
    Object.entries(options).map(([name, { type, short }]) => [
      name,
      { type, ...(short === undefined ? {} : { short }) },
    ]),
  );
  const { values: parsed } = parseArgs({ args, options: grammar });
  const values = Object.freeze(parsed as CliValues);
  if (values.help) {
    if (template !== undefined) usage('Cannot combine help with Profile replacement');
    const lines = Object.entries(options).map(([name, { type, short, description, value }]) => {
      const label = short ? `-${short}, --${name}` : `--${name}`;
      const argument = type === 'string' ? ` <${value ?? 'value'}>` : '';
      return `  ${label}${argument}  ${description}`;
    });
    return {
      help: `Usage: mini-harness ${profile} [launcher-options] [plugin-options]\n\nPlugin options:\n${lines.join('\n')}`,
    };
  }
  checkRequiredDeclarations(inspected.settings, inspected.manifest, hostPlacement);
  for (const declaration of declarations) {
    const own = Object.freeze(
      Object.fromEntries(Object.keys(declaration.options).map((name) => [name, values[name]])),
    );
    const error = declaration.validate?.(own);
    if (error !== undefined) throw new Error(error);
  }
  return { values };
}

/** Only explicitly relative paths before -- are relative to the caller, not the Profile. */
function packageArguments(args: string[]) {
  const separator = args.indexOf('--');
  return args.map((arg, i) => {
    const path = (separator < 0 || i < separator) && /^((?:link:|file:)?)(\.{1,2}(?:[/\\].*)?)$/.exec(arg);
    return path ? path[1] + resolve(path[2]!) : arg;
  });
}

const windows = process.platform === 'win32';
const noPnpm = 'pnpm not found. Install pnpm and add it to PATH.';

async function run(file: string, args: string[], options: Options = {}) {
  try {
    await spawn(file, args, { ...options, stdio: 'inherit' });
    return 0;
  } catch (error) {
    if (!(error instanceof SubprocessError)) throw error;
    if (error.exitCode !== undefined) return error.exitCode;
    if (error.signalName) return 128 + constants.signals[error.signalName as NodeJS.Signals];
    if ((error.cause as NodeJS.ErrnoException)?.code === 'ENOENT' && file === 'pnpm') throw new Error(noPnpm);
    throw error.cause ?? error;
  }
}

function startMaintenance(argv: string[]) {
  const env = {
    MINI_HARNESS_OPERATION: JSON.stringify(argv),
    MINI_HARNESS_NODE: process.execPath,
    MINI_HARNESS_BIN: executable,
  };
  // A native cmd intermediary starts the lease owner outside the launcher's kill-on-close job,
  // in the same console. Only executable paths enter cmd; user arguments never become shell source.
  return windows
    ? run(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/v:off', '/s', '/c', '""%MINI_HARNESS_NODE%" "%MINI_HARNESS_BIN%" --offline-maintenance"'],
        { env, windowsVerbatimArguments: true },
      )
    : run(process.execPath, [executable, '--offline-maintenance'], { env });
}

async function main() {
  const worker = process.argv[2] === '--offline-maintenance';
  const argv: string[] = worker
    ? JSON.parse(process.env.MINI_HARNESS_OPERATION ?? 'null')
    : process.argv.slice(2);
  const invocation = parse(argv);
  if (invocation.kind === 'global') {
    if (invocation.action === 'help') console.log(launcherHelp);
    else if (invocation.action === 'schema') console.log(JSON.stringify(profileSchema, null, 2));
    else
      console.log(
        JSON.parse(readFileSync(new URL(import.meta.resolve('@catyugu/mini-harness/package.json')), 'utf8'))
          .version,
      );
    return;
  }
  if (invocation.kind === 'control') {
    process.exitCode = await controlInstance(getPaths().home, invocation.operation, invocation.id);
    return;
  }
  if (invocation.kind === 'plugin') {
    // The foreground group receives Ctrl+C together. Wait for pnpm (and the admission owner)
    // before exiting: losing a POSIX session leader can hang up the terminal under the worker.
    process.on('SIGINT', () => {});
    if (!worker) {
      process.exitCode = await startMaintenance(argv);
      return;
    }
    delete process.env.MINI_HARNESS_OPERATION;
    delete process.env.MINI_HARNESS_NODE;
    delete process.env.MINI_HARNESS_BIN;
    process.on('SIGTERM', () => {});
    const paths = getPaths();
    ensurePaths(paths);
    process.exitCode = await maintain(paths.home, () =>
      manageProfilePackages(ensureProfile(invocation.profile, paths), (cwd) => {
        // cmd normally searches the working directory first. Only PATH may supply the package manager.
        const pnpm = windows
          ? spawnSync(resolve(process.env.SystemRoot!, 'System32/where.exe'), ['$PATH:pnpm'], {
              encoding: 'utf8',
            })
              .stdout?.split(/\r?\n/)
              .find((file) => extname(file))
          : 'pnpm';
        if (!pnpm) throw new Error(noPnpm);
        const args = ['--config.ignore-scripts=true', ...packageArguments(invocation.args)];
        return run(pnpm, args, { cwd: realpathSync.native(cwd) });
      }),
    );
    return;
  }
  const { profile, cwd, patches, template } = invocation;
  const paths = getPaths(cwd);
  if (invocation.kind === 'dump') {
    process.stdout.write(
      exportProfile(inspectProfile(profile, paths, patches, invocation.defaults, template).settings),
    );
    return;
  }
  if (invocation.kind === 'init') {
    ensurePaths(paths);
    await maintain(paths.home, () => createTemplateProfile(profile, invocation.template, paths));
    return;
  }
  const detachedId = process.env.MINI_HARNESS_DETACHED_INSTANCE;
  delete process.env.MINI_HARNESS_DETACHED_INSTANCE;
  // Explicit inspection must not create a Home, install dependencies or wait for maintenance.
  if (invocation.args.includes('--help') || invocation.args.includes('-h')) {
    const result = await preflight(invocation, paths);
    if ('help' in result) return console.log(result.help);
  }
  ensurePaths(paths);
  let detach = false;
  await serve(
    paths,
    {
      profile,
      patches,
      ...(detachedId === undefined ? {} : { detachedId }),
    },
    async (requireOffline) => {
      const result = await preflight(invocation, paths);
      if ('help' in result) {
        console.log(result.help);
        return;
      }
      if (detachedId !== undefined && !result.values.detached)
        throw new Error('Profile CLI changed during startup');
      detach = !!result.values.detached && detachedId === undefined;
      if (detach) return;
      if (invocation.replace) requireOffline();
      if (template === undefined) ensureProfile(profile, paths);
      else createTemplateProfile(profile, template, paths, invocation.replace);
      return result.values;
    },
  );
  if (detach) {
    const selector = invocation.replace ? '--replace-profile' : '--from-default-profile';
    await detachProfile(
      [
        executable,
        profile,
        '--cwd',
        paths.cwd,
        ...(template === undefined ? [] : [selector, template]),
        ...patches.flatMap((patch) => ['--patch', patch]),
        '--',
        ...invocation.args,
      ],
      paths,
    );
  }
}

main().catch((error) => {
  console.error('mini-harness:', error.message);
  process.exitCode = 1;
});
