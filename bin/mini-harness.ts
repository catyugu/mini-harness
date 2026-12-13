#!/usr/bin/env node
import {
  bootProfile,
  dumpProfile,
  ensureProfile,
  recreateProfile,
  lockInstance,
  requestInstance,
  runPackageManager,
} from '@mini-harness/host';
import { profileSchema } from '@mini-harness/cordis-include';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { getPaths, ensurePaths } from '@mini-harness/platform/paths';

const executable = fileURLToPath(import.meta.url);

function help() {
  console.log(`mini-harness — minimal native agent harness

Usage:
  mini-harness [--profile] <name> [options] [app-args...]
  mini-harness plugin --profile <name> <npm-args...>

Options:
  -V, --version                    Print version
  --profile <name>                 Select a Profile package (default: web)
  --from-default-profile <name>    Replace the selected Profile with a shipped template
  --patch <path>                   Apply an extra YAML overlay (repeatable)
  --dump-config                    Print the composed configuration without mounting
  --dump-config-schema             Print the Profile layer JSON Schema
  --dump-default-config            Print configuration without user or extra overlays
  --cwd <path>                     Select the workspace
  -h, --help                       Show launcher help (or the selected application's help)

Launcher options must precede application arguments. The selected Profile's
plugins own everything from the first unrecognized argument onward.

Examples:
  mini-harness web
  mini-harness rescue --from-default-profile web
  mini-harness web --patch ./extra.yml
  mini-harness web --help

Commands: status, stop (a Profile name may precede them)
Profiles: ~/.mini-harness/profiles/<name> (or MINI_HARNESS_HOME)
`);
}

function parse(argv: string[]) {
  const args: {
    help?: boolean;
    version?: boolean;
    template?: string;
    dump?: 'config' | 'schema' | 'default';
    cwd: string;
    profile: string;
    patches: string[];
    appArgs: string[];
    command?: 'status' | 'stop';
    named: boolean;
  } = {
    cwd: process.cwd(),
    profile: 'web',
    patches: [],
    appArgs: [],
    named: false,
  };
  const value = (index: number, option: string) => {
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) throw new Error(option + ' requires a value');
    return next;
  };
  for (let i = 0, flag: string | undefined; (flag = argv[i]) !== undefined; i++) {
    if (flag === '--') {
      args.appArgs.push(...argv.slice(i + 1));
      break;
    } else if (flag === '--profile') {
      if (args.named) throw new Error('Specify one Profile');
      args.profile = value(i++, flag);
      args.named = true;
    } else if (flag === '--from-default-profile') args.template = value(i++, flag);
    else if (flag === '--patch') args.patches.push(resolve(value(i++, flag)));
    else if (flag === '--dump-config') args.dump = 'config';
    else if (flag === '--dump-config-schema') args.dump = 'schema';
    else if (flag === '--dump-default-config') args.dump = 'default';
    else if (flag === '--version' || flag === '-V') args.version = true;
    else if ((flag === '--help' || flag === '-h') && !args.named) args.help = true;
    else if (flag === '--cwd') args.cwd = resolve(value(i++, flag));
    else if (flag === 'status' || flag === 'stop') {
      if (args.command) throw new Error('Specify one command');
      args.command = flag;
    } else if (!args.named && !args.command && !flag.startsWith('-')) {
      args.profile = flag;
      args.named = true;
    } else {
      args.appArgs.push(...argv.slice(i));
      break;
    }
  }
  if (args.command && (args.appArgs.length || args.patches.length || args.template || args.dump))
    throw new Error('Profile startup options require the start command');
  return args;
}

async function serve(
  paths: ReturnType<typeof getPaths>,
  profile: string,
  appArgs: string[],
  patches: string[],
) {
  let phase: 'starting' | 'running' | 'stopping' = 'starting';
  let runtime: Awaited<ReturnType<typeof bootProfile>> | undefined;
  const unlock = await lockInstance(paths.home, {
    status(operation) {
      const details: string[] = [];
      if (operation === 'status' && runtime) {
        for (const { callback } of runtime.ctx.events.listeners('harness/status')) {
          try {
            const detail = callback();
            if (detail) details.push(detail);
          } catch (error) {
            details.push('Status unavailable: ' + (error instanceof Error ? error.message : String(error)));
          }
        }
      }
      return { pid: process.pid, profile, phase, details };
    },
    shutdown: () => shutdown(),
  });
  const controller = new AbortController();
  let ending: Promise<void> | undefined;
  const signal = () => shutdown();
  function shutdown(exitCode?: number, afterClose?: () => void | Promise<void>) {
    if (ending) return;
    if (exitCode !== undefined) process.exitCode = exitCode;
    phase = 'stopping';
    const release = async () => {
      process.off('SIGTERM', signal);
      process.off('SIGINT', signal);
      await unlock();
    };
    ending = boot
      .then(async (app) => {
        try {
          await app.close();
        } finally {
          await release();
        }
        await afterClose?.();
      }, release)
      .catch((error) => {
        console.error('mini-harness:', error.message);
        process.exitCode = 1;
      });
    controller.abort();
  }
  process.on('SIGTERM', signal);
  process.on('SIGINT', signal);
  const boot = bootProfile(profile, paths, {
    interactive: true,
    args: appArgs,
    argv: [
      executable,
      '--profile',
      profile,
      '--cwd',
      paths.cwd,
      ...patches.flatMap((patch) => ['--patch', patch]),
      '--',
      ...appArgs,
    ],
    patches,
    signal: controller.signal,
    shutdown,
  });

  try {
    runtime = await boot;
    if (ending) await ending;
    else phase = 'running';
  } catch (error) {
    shutdown(1);
    await ending;
    throw error;
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'plugin') {
    const [, option, name, ...npmArgs] = argv;
    if (option !== '--profile' || !name || !npmArgs.length)
      throw new Error('Usage: mini-harness plugin --profile <name> <npm-args...>');
    const paths = getPaths();
    ensurePaths(paths);
    const unlock = await lockInstance(paths.home);
    try {
      await runPackageManager(ensureProfile(name, paths), npmArgs);
    } finally {
      await unlock();
    }
    return;
  }
  const args = parse(argv);
  if (args.version) {
    console.log(
      JSON.parse(readFileSync(new URL(import.meta.resolve('@catyugu/mini-harness/package.json')), 'utf8'))
        .version,
    );
    return;
  }
  if (args.help) return help();
  if (args.dump === 'schema') {
    console.log(JSON.stringify(profileSchema, null, 2));
    return;
  }
  const paths = getPaths(args.cwd);
  ensurePaths(paths);
  if (args.template) {
    const unlock = await lockInstance(paths.home);
    try {
      recreateProfile(args.profile, args.template, paths);
    } finally {
      await unlock();
    }
  }
  // A named Profile must resolve before any command runs: an unknown or invalid Profile is a
  // configuration error, never a statement about whether this configuration directory is in use.
  if (args.named) ensureProfile(args.profile, paths);
  if (args.dump) {
    process.stdout.write(dumpProfile(args.profile, paths, args.patches, args.dump === 'default'));
    return;
  }
  if (args.command) {
    const status = await requestInstance(paths.home, args.command);
    if (!status) {
      console.log('mini-harness is not running');
      if (args.command === 'status') process.exitCode = 1;
      return;
    }
    if (args.command === 'status') {
      const line = `mini-harness is ${status.phase} (Profile ${status.profile}, PID ${status.pid})`;
      console.log([line, ...status.details].join(' '));
      return;
    }
    const deadline = Date.now() + 10000;
    do {
      await sleep(100);
      const current = await requestInstance(paths.home, 'status');
      if (current?.pid === status.pid) continue;
      if (!current) {
        // The control credential is removed before the instance releases its lock.
        // Confirm release rather than reporting a successful stop during that interval.
        try {
          const unlock = await lockInstance(paths.home);
          await unlock();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') continue;
          throw error;
        }
      }
      console.log('mini-harness stopped');
      return;
    } while (Date.now() < deadline);
    throw new Error('mini-harness is still shutting down');
  }
  await serve(paths, args.profile, args.appArgs, args.patches);
}

main().catch((error) => {
  console.error('mini-harness:', error.message);
  process.exitCode = 1;
});
