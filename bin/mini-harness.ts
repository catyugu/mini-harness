#!/usr/bin/env node
import { controlInstance, detachProfile, maintain, serve } from '@mini-harness/host';
import {
  cliModules,
  ensureProfile,
  hostPlacement,
  inspectProfile,
  profileBundleUpdate,
  recreateProfile,
  type CliDeclaration,
  type CliValues,
} from '@mini-harness/profile';
import {
  checkRequiredDeclarations,
  exportProfile,
  isProfileName,
  profileSchema,
} from '@mini-harness/cordis-include';
import { accessSync, constants, readFileSync, realpathSync } from 'node:fs';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { getPaths, ensurePaths } from '@mini-harness/environment';

const executable = fileURLToPath(import.meta.url);
const launcherHelp = `mini-harness — minimal native agent harness

Usage:
  mini-harness <profile> [launcher-options] [plugin-options]
  mini-harness <profile> plugin add <package | ./archive.tgz | link:./directory>
  mini-harness <profile> plugin remove <package>
  mini-harness <profile> plugin <npm-args...>
  mini-harness status [instance-id]
  mini-harness stop [instance-id]       Omit the ID only when at most one instance is running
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
  | { kind: 'control'; operation: 'status' | 'stop'; id?: string }
  | { kind: 'npm'; profile: string; args: string[] }
  | (Selection & ({ kind: 'dump'; defaults: boolean } | { kind: 'launch'; args: string[] }));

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
    if (!args.length) usage('Profile plugin requires npm arguments');
    return { kind: 'npm', profile, args };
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
    if (option === 'dump-config' || option === 'dump-default-config') {
      if (defaults !== undefined) usage('Specify one dump mode');
      defaults = option === 'dump-default-config';
      continue;
    }
    const value = rest[++i];
    if (!value || value.startsWith('-')) usage(flag + ' requires a value');
    if (option === 'cwd') selection.cwd = resolve(value);
    else if (option === 'patch') selection.patches.push(resolve(value));
    else selection.template = value;
  }
  const args = rest.slice(i);
  if (defaults !== undefined) {
    if (args.length || (defaults && selection.patches.length))
      usage('Conflicting dump options or application arguments');
    return { ...selection, kind: 'dump', defaults };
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

/** npm comes with regular Node installations; no package manager is shipped with mini-harness. */
function npmCli(env: NodeJS.ProcessEnv = process.env) {
  const cli =
    env.MINI_HARNESS_NPM_CLI ??
    resolve(
      dirname(process.execPath),
      process.platform === 'win32'
        ? 'node_modules/npm/bin/npm-cli.js'
        : '../lib/node_modules/npm/bin/npm-cli.js',
    );
  try {
    accessSync(cli, constants.R_OK);
  } catch {
    throw new Error(
      'npm CLI was not found alongside Node. Install Node with npm or set MINI_HARNESS_NPM_CLI.',
    );
  }
  return cli;
}

// Let the npm writer itself own admission. Killing a wrapper must not leave a writer running.
async function runPackageManager(directory: string, args: readonly string[]) {
  const cli = resolve(npmCli());
  let argv = args;
  let requested: ((name: string, spec: string) => boolean) | undefined;
  const command = args[0] ?? '';
  const install = ['add', 'install', 'i'];
  const update = ['update', 'up', 'upgrade', 'udpate'];
  let updating = false;
  if (command.startsWith('-') || install.includes(command) || update.includes(command)) {
    // Parse with the selected npm's own option definitions, not a second flag table.
    const require = createRequire(realpathSync(cli));
    const { definitions, shorthands } = require('@npmcli/config/lib/definitions');
    const types = Object.fromEntries(
      Object.entries<{ type: unknown }>(definitions).map(([name, { type }]) => [name, type]),
    );
    const options = require('nopt')(types, shorthands, [...args], 0);
    const [verb, ...operands]: string[] = options.argv.remain;
    const saved =
      options.save !== false &&
      !options.global &&
      options.prefix === undefined &&
      !options['package-lock-only'] &&
      !options['dry-run'];
    updating = saved && update.includes(verb ?? '');
    if (install.includes(verb ?? '') && operands.length) {
      const npa = require('npm-package-arg');
      const local = new Map<string, string>();
      const targets = operands.map((raw) => {
        const spec = npa(raw.startsWith('link:') ? 'file:' + resolve(raw.slice(5)) : raw);
        if (spec.type !== 'directory' && spec.type !== 'file') return spec;
        const argument = (spec.name ? spec.name + '@' : '') + 'file:' + spec.fetchSpec;
        local.set(raw, argument);
        return spec;
      });
      argv = args.map((arg) => local.get(arg) ?? arg);
      if (saved)
        requested = (name, value) =>
          targets.some((target) => {
            if (target.name) return target.name === name;
            const installed = npa.resolve(name, value, directory);
            if (installed.type !== target.type) return false;
            const match =
              target.type === 'directory' || target.type === 'file'
                ? installed.fetchSpec === target.fetchSpec ||
                  (target.type === 'directory' && installed.fetchSpec === realpathSync(target.fetchSpec))
                : (installed.hosted?.shortcut() ?? installed.saveSpec) ===
                  (target.hosted?.shortcut() ?? target.saveSpec);
            // An anonymous source selects its package name, not another alias to that source.
            return (
              match &&
              JSON.parse(readFileSync(join(directory, 'node_modules', name, 'package.json'), 'utf8')).name ===
                name
            );
          });
    }
  }
  const reconcile = profileBundleUpdate(directory, requested, updating);
  process.chdir(directory);
  process.argv = [process.execPath, cli, ...argv];
  process.env.npm_config_install_links = 'false';
  process.env.npm_config_ignore_scripts ??= 'true';
  const finish = (code: number) => {
    if (code) return;
    try {
      reconcile();
    } catch (error) {
      console.error(
        'npm succeeded, but bundle changes were not saved. Packages are installed, not mounted. Fix the bundle declaration or resource and add the package again.',
        error instanceof Error ? error.message : error,
      );
      process.exitCode = 1;
    }
  };
  // Also handle an npm entry that exits during import. npm's own exit listener sets process.exitCode,
  // so run after it once registered. The writer holds Home admission until its actual exit.
  process.once('exit', finish);
  await import(pathToFileURL(cli).href);
  process.off('exit', finish).once('exit', finish);
  await once(process, 'exit');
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
    process.exitCode = await controlInstance(getPaths().home, invocation.operation, invocation.id);
    return;
  }
  if (invocation.kind === 'npm') {
    const paths = getPaths();
    ensurePaths(paths);
    await maintain(paths.home, () =>
      runPackageManager(ensureProfile(invocation.profile, paths), invocation.args),
    );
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
      await maintain(paths.home, () => {
        const output = dump();
        recreateProfile(profile, template, paths);
        process.stdout.write(output);
      });
    }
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
      ...(template === undefined ? {} : { template }),
    },
    async () => {
      const result = await preflight(invocation, paths);
      if ('help' in result) {
        console.log(result.help);
        return;
      }
      if (detachedId !== undefined && !result.values.detached)
        throw new Error('Profile CLI changed during startup');
      detach = !!result.values.detached && detachedId === undefined;
      if (!detach) return result.values;
    },
  );
  if (detach)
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
}

main().catch((error) => {
  console.error('mini-harness:', error.message);
  process.exitCode = 1;
});
