#!/usr/bin/env node
import { bootProfile } from '@mini-harness/host/application';
import { allowsDetachment, dumpProfile, ensureProfile, recreateProfile } from '@mini-harness/host/profile';
import { profileSchema } from '@mini-harness/cordis-include/plugin/profile-include';
import { spawn } from 'node:child_process';
import { openSync, closeSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readJson } from '@mini-harness/platform/json';
import { LocalSecretProtectionError, readLocalSecret } from '@mini-harness/platform/local-secret';
import { getPaths, ensurePaths } from '@mini-harness/platform/paths';
import { instanceHolder, lockInstance, requestInstance } from '@mini-harness/host/process';

const executable = fileURLToPath(import.meta.url);
/** The Web plugin's credential store, protected for the current user by `writeLocalSecret`. */
const credentialFile = 'instance-credential.json';
const credentialFormat = /^[a-f0-9]{64}$/;

/**
 * The address the Web server published under `paths.pid`, and only for the process answering now.
 * The file names an address without a credential, so `status` adds the fragment from the store
 * instead of a token ever being written in the clear.
 */
function publishedUrl(file: string, pid: number) {
  let state: { pid?: unknown; url?: unknown };
  try {
    state = readJson<{ pid?: unknown; url?: unknown }>(file, {});
  } catch {
    return;
  }
  if (!state || state.pid !== pid || typeof state.url !== 'string') return;
  return state.url;
}
type StartupResult = { ready: string[] } | { error: string };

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
  --detached                       Run independently of this terminal
  --cwd <path>                     Select the workspace
  -h, --help                       Show launcher help (or the selected application's help)

Examples:
  mini-harness web
  mini-harness rescue --from-default-profile web
  mini-harness web --patch ./extra.yml --port 3838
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
    detached: boolean;
    serve: boolean;
    cwd: string;
    profile: string;
    patches: string[];
    flags: string[];
    command?: 'status' | 'stop';
    named: boolean;
  } = {
    detached: false,
    serve: false,
    cwd: process.cwd(),
    profile: 'web',
    patches: [],
    flags: [],
    named: false,
  };
  const value = (index: number, option: string) => {
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) throw new Error(option + ' requires a value');
    return next;
  };
  for (let i = 0, flag: string | undefined; (flag = argv[i]) !== undefined; i++) {
    if (flag === '--') {
      args.flags.push(...argv.slice(i + 1));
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
    else if (flag === '--detached') args.detached = true;
    else if (flag === '--serve') args.serve = true;
    else if (flag === '--cwd') args.cwd = resolve(value(i++, flag));
    else if (!args.flags.length && (flag === 'status' || flag === 'stop')) {
      if (args.command) throw new Error('Specify one command');
      args.command = flag;
    } else if (!args.named && !args.command && !args.flags.length && !flag.startsWith('-')) {
      args.profile = flag;
      args.named = true;
    } else args.flags.push(flag);
  }
  if (
    args.command &&
    (args.detached || args.serve || args.flags.length || args.patches.length || args.template || args.dump)
  )
    throw new Error('Profile startup flags require the start command');
  return args;
}

async function detached(
  paths: ReturnType<typeof getPaths>,
  profile: string,
  flags: string[],
  patches: string[],
) {
  if (!allowsDetachment(profile, paths, patches))
    throw new Error('Profile ' + profile + ' does not support --detached');
  const running = await requestInstance(paths.home, 'status');
  if (running) throw new Error(instanceHolder(paths.home, running));
  const output = openSync(paths.log, 'a', 0o600);
  let child;
  try {
    child = spawn(
      process.execPath,
      [
        executable,
        '--serve',
        '--profile',
        profile,
        '--cwd',
        paths.cwd,
        ...patches.flatMap((patch) => ['--patch', patch]),
        '--',
        ...flags,
      ],
      {
        cwd: paths.cwd,
        env: { ...process.env, MINI_HARNESS_HOME: paths.home },
        detached: true,
        stdio: ['ignore', output, output, 'ipc'],
        windowsHide: true,
      },
    );
  } finally {
    closeSync(output);
  }
  const failure = (reason: string) => new Error(reason + '. See ' + paths.log);
  let timeout: NodeJS.Timeout | undefined;
  let announcements: string[];
  try {
    announcements = await new Promise<string[]>((resolve, reject) => {
      timeout = setTimeout(() => {
        reject(failure('Detached Profile did not become ready in 30 seconds'));
        child.kill();
      }, 30000);
      child.once('exit', (code, signal) =>
        reject(failure('Detached Profile exited during startup (' + (signal ?? code) + ')')),
      );
      child.once('error', reject);
      child.once('disconnect', () => reject(failure('Detached Profile closed its startup channel')));
      child.once('message', (message: StartupResult) => {
        if ('ready' in message) resolve(message.ready);
        else reject(failure(message.error));
      });
    });
  } finally {
    clearTimeout(timeout);
    if (child.connected) child.disconnect();
    child.unref();
  }
  console.log('mini-harness started independently (PID ' + child.pid + ')');
  for (const message of announcements) console.log(message);
}

async function serve(
  paths: ReturnType<typeof getPaths>,
  profile: string,
  flags: string[],
  detached: boolean,
  patches: string[],
) {
  let phase: 'starting' | 'running' | 'stopping' = 'starting';
  function report(result: StartupResult) {
    if (!detached || !process.connected) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      process.send!(result, (error) => (error ? reject(error) : resolve()));
    });
  }

  const unlock = await lockInstance(paths.home, {
    status: () => ({ pid: process.pid, profile, phase }),
    shutdown: () => shutdown(),
  }).catch(async (error: Error) => {
    await report({ error: error.message });
    throw error;
  });
  const announcements: string[] = [];
  const controller = new AbortController();
  let ending: Promise<void> | undefined;
  const signal = () => shutdown();
  function shutdown(exitCode?: number) {
    if (ending) return;
    if (exitCode !== undefined) process.exitCode = exitCode;
    phase = 'stopping';
    ending = boot
      .then(
        (app) => app.close(),
        () => {},
      )
      .finally(async () => {
        process.off('SIGTERM', signal);
        process.off('SIGINT', signal);
        await unlock();
      })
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
    flags,
    detached,
    patches,
    signal: controller.signal,
    shutdown,
    announce: detached ? (message) => announcements.push(message) : (message) => console.log(message),
  });

  try {
    await boot;
    if (!ending) {
      phase = 'running';
      await report({ ready: announcements });
    } else {
      await ending;
    }
  } catch (error) {
    shutdown(1);
    await ending;
    // The parent owns the IPC connection and closes it after reading this result.
    await report({ error: error instanceof Error ? error.message : String(error) });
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
      const { runPackageManager } = await import('@mini-harness/plugins/registry-client');
      await runPackageManager(ensureProfile(name, paths), npmArgs);
    } finally {
      await unlock();
    }
    return;
  }
  const args = parse(argv);
  if (args.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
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
      const url = publishedUrl(paths.pid, status.pid);
      if (!url) {
        console.log(line);
        return;
      }
      const credential = await readLocalSecret(join(paths.home, credentialFile)).catch((error) => {
        if (error instanceof LocalSecretProtectionError) return undefined;
        throw error;
      });
      if (!credential || !credentialFormat.test(credential)) {
        console.log(line);
        console.error(
          'mini-harness cannot print the Web address: its credential is missing or unreadable. ' +
            'Restart the instance with --reset-token to store a new one.',
        );
        process.exitCode = 1;
        return;
      }
      console.log(line + ' at ' + url + '/#token=' + credential);
      return;
    }
    const deadline = Date.now() + 10000;
    do {
      await sleep(100);
      if ((await requestInstance(paths.home, 'status'))?.pid !== status.pid) {
        console.log('mini-harness stopped');
        return;
      }
    } while (Date.now() < deadline);
    throw new Error('mini-harness is still shutting down');
  }
  if (args.detached && !args.serve) await detached(paths, args.profile, args.flags, args.patches);
  else await serve(paths, args.profile, args.flags, args.serve, args.patches);
}

main().catch((error) => {
  console.error('mini-harness:', error.message);
  process.exitCode = 1;
});
