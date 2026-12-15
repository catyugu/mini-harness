#!/usr/bin/env node
import { controlInstance, detachProfile, lockInstance, serve } from '@mini-harness/host';
import {
  cliModules,
  ensureProfile,
  hostPlacement,
  inspectProfile,
  recreateProfile,
  runPackageManager,
  type CliDeclaration,
  type CliValues,
} from '@mini-harness/profile';
import { checkRequiredDeclarations, exportProfile, profileSchema } from '@mini-harness/cordis-include';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { getPaths, ensurePaths, profileDirectory } from '@mini-harness/platform/paths';

const executable = fileURLToPath(import.meta.url);
const launcherHelp = `mini-harness — minimal native agent harness

Usage:
  mini-harness <profile> [launcher-options] [plugin-options]
  mini-harness <profile> plugin <npm-args...>
  mini-harness status | stop
  mini-harness --help | --version | --dump-config-schema

Launcher options:
  --from-default-profile <name>    Replace the selected Profile with a shipped template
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
  | { kind: 'control'; operation: 'status' | 'stop' }
  | { kind: 'npm'; profile: string; args: string[] }
  | (Selection & ({ kind: 'dump'; defaults: boolean } | { kind: 'launch'; args: string[] }));

const globals = new Map([
  ['--help', 'help'],
  ['-h', 'help'],
  ['--version', 'version'],
  ['-V', 'version'],
  ['--dump-config-schema', 'schema'],
] as const);
const launcherOptions = new Set([
  'cwd',
  'patch',
  'from-default-profile',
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
  const action = globals.get(profile as Parameters<typeof globals.get>[0]);
  if (action || profile === 'status' || profile === 'stop') {
    if (rest.length) usage('Unexpected arguments after ' + profile);
    if (action) return { kind: 'global', action };
    return { kind: 'control', operation: profile as 'status' | 'stop' };
  }
  if (profile.startsWith('-') || profile === 'plugin') usage('An explicit Profile is required');
  profileDirectory(profile, getPaths());
  if (rest[0] === 'plugin') {
    const args = rest.slice(1);
    if (!args.length) usage('Profile plugin requires npm arguments');
    return { kind: 'npm', profile, args };
  }
  const selection: Selection = { profile, cwd: process.cwd(), patches: [] };
  const seen = new Set<string>();
  let dump: 'config' | 'default' | undefined;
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
    if (option === 'dump-config' || option === 'dump-default-config') {
      if (dump) usage('Specify one dump mode');
      dump = option === 'dump-config' ? 'config' : 'default';
      continue;
    }
    const value = rest[++i];
    if (!value || value.startsWith('-')) usage(flag + ' requires a value');
    if (option === 'cwd') selection.cwd = resolve(value);
    else if (option === 'patch') selection.patches.push(resolve(value));
    else selection.template = value;
  }
  const args = rest.slice(i);
  if (dump) {
    if (args.length || (dump === 'default' && selection.patches.length))
      usage('Conflicting dump options or application arguments');
    return { ...selection, kind: 'dump', defaults: dump === 'default' };
  }
  return { ...selection, kind: 'launch', args };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

async function preflight(selection: Selection & { args: string[] }, paths: ReturnType<typeof getPaths>) {
  const { profile, patches, template, args } = selection;
  const inspected = inspectProfile(profile, paths, patches, false, template);
  const options: Record<string, CliDeclaration['options'][string]> = {
    help: { type: 'boolean', short: 'h', description: 'Show help' },
  };
  const owners = new Map<string, string>();
  const aliases = new Map([
    ['h', 'launcher'],
    ['V', 'launcher'],
  ]);
  const declarations: CliDeclaration[] = [];
  for await (const { url, cli } of cliModules(inspected, profile, paths, patches)) {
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
    const lines = Object.entries(options).map(
      ([name, { type, short, description, value }]) =>
        '  ' +
        (short ? '-' + short + ', ' : '') +
        '--' +
        name +
        (type === 'string' ? ' <' + (value ?? 'value') + '>' : '') +
        '  ' +
        description,
    );
    return {
      help:
        'Usage: mini-harness ' +
        profile +
        ' [launcher-options] [plugin-options]\n\nPlugin options:\n' +
        lines.join('\n'),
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

async function main() {
  const invocation = parse(process.argv.slice(2));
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
    process.exitCode = await controlInstance(getPaths().home, invocation.operation);
    return;
  }
  if (invocation.kind === 'npm') {
    const paths = getPaths();
    ensurePaths(paths);
    const unlock = await lockInstance(paths.home);
    try {
      await runPackageManager(ensureProfile(invocation.profile, paths), invocation.args);
    } finally {
      await unlock();
    }
    return;
  }
  const { profile, cwd, patches, template } = invocation;
  const paths = getPaths(cwd);
  if (invocation.kind === 'dump') {
    const dump = () =>
      exportProfile(inspectProfile(profile, paths, patches, invocation.defaults, template).settings);
    if (template === undefined) process.stdout.write(dump());
    else {
      dump();
      ensurePaths(paths);
      const unlock = await lockInstance(paths.home);
      try {
        const output = dump();
        recreateProfile(profile, template, paths);
        process.stdout.write(output);
      } finally {
        await unlock();
      }
    }
    return;
  }
  const checked = await preflight(invocation, paths);
  if ('help' in checked) {
    console.log(checked.help);
    return;
  }
  const background = process.env.MINI_HARNESS_DETACHED_CHILD === '1';
  delete process.env.MINI_HARNESS_DETACHED_CHILD;
  ensurePaths(paths);
  if (checked.values.detached && !background) {
    await detachProfile(
      [
        executable,
        profile,
        '--cwd',
        paths.cwd,
        ...(template === undefined ? [] : ['--from-default-profile', template]),
        ...patches.flatMap((patch) => ['--patch', patch]),
        '--',
        ...invocation.args,
      ],
      paths,
    );
    return;
  }
  await serve(
    paths,
    { profile, patches, background, ...(template === undefined ? {} : { template }) },
    async () => {
      const current = await preflight(invocation, paths);
      if ('help' in current) throw new Error('Unexpected help during launch');
      if (Boolean(current.values.detached) !== Boolean(checked.values.detached))
        throw new Error('Profile CLI changed during startup');
      return current.values;
    },
  );
}

main().catch((error) => {
  console.error('mini-harness:', error.message);
  process.exitCode = 1;
});
