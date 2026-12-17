// Job lifecycle and quoting adapted from DeepSeek Harness (MIT).
// Copyright (c) 2026 DeepSeek; see ../THIRD_PARTY_NOTICES.md.
import { closeSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, extname, resolve } from 'node:path';
import type koffi from 'koffi';
import type { ProcessCommand } from '@mini-harness/process';

const require = createRequire(import.meta.url);

function quoteArg(argument: string): string {
  if (argument === '') return '""';
  if (!/[\s"]/u.test(argument)) return argument;
  let quoted = '"';
  for (let index = 0; index < argument.length; index++) {
    let backslashes = 0;
    while (argument.charAt(index) === '\\') {
      backslashes++;
      index++;
    }
    if (index === argument.length) quoted += '\\'.repeat(backslashes * 2);
    else if (argument.charAt(index) === '"') quoted += '\\'.repeat(backslashes * 2 + 1) + '"';
    else quoted += '\\'.repeat(backslashes) + argument.charAt(index);
  }
  return quoted + '"';
}

function environment(env: NodeJS.ProcessEnv) {
  const values = new Map<string, [string, string]>();
  for (const key of Object.keys(env).sort()) {
    const value = env[key];
    const folded = key.toUpperCase();
    if (value !== undefined && !values.has(folded)) values.set(folded, [key, value]);
  }
  return values;
}

// Match the essential Windows environment entries supplied by libuv for spawn
// with an explicit env. An otherwise valid sparse env can break native startup.
function targetEnvironment(env: NodeJS.ProcessEnv) {
  const values = environment(env);
  const host = environment(process.env);
  for (const key of [
    'HOMEDRIVE',
    'HOMEPATH',
    'LOGONSERVER',
    'PATH',
    'SYSTEMDRIVE',
    'SYSTEMROOT',
    'TEMP',
    'USERDOMAIN',
    'USERNAME',
    'USERPROFILE',
    'WINDIR',
  ]) {
    const entry = host.get(key);
    if (entry && !values.has(key)) values.set(key, entry);
  }
  return values;
}

function executable(file: string, cwd: string, env: ReturnType<typeof environment>) {
  const host = environment(process.env);
  const roots = [''];
  if (!/[\\/]/.test(file) && !/^[A-Za-z]:/.test(file)) {
    if (host.has('NODEFAULTCURRENTDIRECTORYINEXEPATH')) roots.pop();
    roots.push(...(env.get('PATH')?.[1] ?? host.get('PATH')?.[1] ?? '').split(delimiter));
  }
  for (const root of roots) {
    const candidate = resolve(cwd, root.replace(/^"|"$/g, ''), file);
    for (const path of extname(candidate)
      ? [candidate]
      : [candidate + '.exe', candidate + '.com', candidate]) {
      if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
    }
  }
  throw new Error('Windows process executable not found');
}

function createJob(command: ProcessCommand) {
  if (process.arch !== 'x64' && process.arch !== 'arm64')
    throw new Error('Windows managed processes require x64 or arm64');
  const k: typeof koffi = require('koffi');
  const kernel = k.load('kernel32.dll');
  const bind = (name: string, result: string, args: string[]) => kernel.func('__stdcall', name, result, args);
  const lastError = bind('GetLastError', 'uint32', []);
  const close = bind('CloseHandle', 'int', ['void *']);
  const createJobObject = bind('CreateJobObjectW', 'void *', ['void *', 'str16']);
  const setJob = bind('SetInformationJobObject', 'int', ['void *', 'int', 'void *', 'uint32']);
  const queryJob = bind('QueryInformationJobObject', 'int', ['void *', 'int', 'void *', 'uint32', 'void *']);
  const terminateJob = bind('TerminateJobObject', 'int', ['void *', 'uint32']);
  const resume = bind('ResumeThread', 'uint32', ['void *']);
  const wait = bind('WaitForSingleObject', 'uint32', ['void *', 'uint32']);
  const exitCode = bind('GetExitCodeProcess', 'int', ['void *', 'void *']);
  const inherit = bind('SetHandleInformation', 'int', ['void *', 'uint32', 'uint32']);
  const initialize = bind('InitializeProcThreadAttributeList', 'int', [
    'void *',
    'uint32',
    'uint32',
    'void *',
  ]);
  const update = bind('UpdateProcThreadAttribute', 'int', [
    'void *',
    'uint32',
    'uint64',
    'void *',
    'uint64',
    'void *',
    'void *',
  ]);
  const deleteList = bind('DeleteProcThreadAttributeList', 'void', ['void *']);
  const create = bind('CreateProcessW', 'int', [
    'str16',
    'void *',
    'void *',
    'void *',
    'int',
    'uint32',
    'void *',
    'str16',
    'void *',
    'void *',
  ]);
  const getHandle = k.load(null).func('uv_get_osfhandle', k.pointer('void'), ['int']);
  const failure = (name: string) => new Error(name + ' failed (Win32 ' + lastError() + ')');
  const check = (ok: unknown, name: string) => {
    if (!ok) throw failure(name);
  };

  const job = createJobObject(null, null) as bigint | null;
  if (!job) throw failure('CreateJobObjectW');
  let target = 0n;
  let thread = 0n;
  let attributes: ReturnType<typeof k.alloc> | undefined;
  let initialized = false;
  const enabled: bigint[] = [];
  const handles = Buffer.alloc(24);
  const jobs = Buffer.alloc(8);
  jobs.writeBigUInt64LE(job);
  try {
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, 64-bit Windows ABI.
    const limits = Buffer.alloc(144);
    limits.writeUInt32LE(0x2000, 16); // KILL_ON_JOB_CLOSE, without breakaway.
    check(setJob(job, 9, limits, limits.length), 'SetInformationJobObject');

    for (let index = 0; index < 3; index++) {
      const handle = getHandle(index + 4) as bigint | null;
      if (!handle || handle === 0xffffffffffffffffn || handle === 0xfffffffffffffffen)
        throw new Error('Windows process runner has an invalid stdio carrier');
      check(inherit(handle, 1, 1), 'SetHandleInformation');
      enabled.push(handle);
      handles.writeBigUInt64LE(handle, index * 8);
    }
    // Atomically establish Job membership at creation, before the target can exist outside it.
    // STARTUPINFOEXW also restricts inheritance to the three stdio handles.
    const size = Buffer.alloc(8);
    initialize(null, 2, 0, size);
    const length = Number(size.readBigUInt64LE());
    if (!length) throw failure('InitializeProcThreadAttributeList');
    attributes = k.alloc('uint8', length);
    check(initialize(attributes, 2, 0, size), 'InitializeProcThreadAttributeList');
    initialized = true;
    check(
      update(attributes, 0, 0x20002, handles, handles.length, null, null),
      'UpdateProcThreadAttribute(HANDLE_LIST)',
    );
    check(
      update(attributes, 0, 0x2000d, jobs, jobs.length, null, null),
      'UpdateProcThreadAttribute(JOB_LIST)',
    );

    const startup = Buffer.alloc(112);
    startup.writeUInt32LE(startup.length);
    startup.writeUInt32LE(0x101, 60); // STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES
    handles.copy(startup, 80);
    startup.writeBigUInt64LE(attributes as bigint, 104);
    const info = Buffer.alloc(24);
    const env = targetEnvironment(command.env ?? process.env);
    const application = executable(command.file, command.cwd, env);
    const args = command.args ?? [];
    const argv = command.windowsVerbatimArguments ? args : args.map(quoteArg);
    const line = Buffer.from([quoteArg(command.file), ...argv].join(' ') + '\0', 'utf16le');
    const block = Buffer.from(
      [...env]
        .sort(([a], [b]) => {
          if (a === b) return 0;
          return a < b ? -1 : 1;
        })
        .map(([, [key, value]]) => key + '=' + value)
        .join('\0') + '\0\0',
      'utf16le',
    );
    check(
      create(application, line, null, null, 1, 0x80404, block, command.cwd, startup, info),
      'CreateProcessW',
    );
    target = info.readBigUInt64LE(0);
    thread = info.readBigUInt64LE(8);
    if (!target || !thread) throw new Error('CreateProcessW returned invalid handles');
    if (resume(thread) === 0xffffffff) throw failure('ResumeThread');
    check(close(thread), 'CloseHandle(thread)');
    thread = 0n;
  } catch (error) {
    // Even a suspended target is already in the Job. Closing it kills every member.
    if (target) close(target);
    if (thread) close(thread);
    close(job);
    throw error;
  } finally {
    if (initialized) deleteList(attributes);
    if (attributes !== undefined) k.free(attributes);
    // Attribute values must remain alive until DeleteProcThreadAttributeList returns.
    handles.fill(0);
    jobs.fill(0);
    for (const handle of enabled) inherit(handle, 1, 0);
  }

  return {
    terminate() {
      check(terminateJob(job, 1), 'TerminateJobObject');
    },
    pollExit(): number | undefined {
      const status = wait(target, 0);
      if (status === 258) return undefined;
      if (status !== 0) throw failure('WaitForSingleObject');
      const code = Buffer.alloc(4);
      check(exitCode(target, code), 'GetExitCodeProcess');
      check(close(target), 'CloseHandle(process)');
      target = 0n;
      return code.readUInt32LE();
    },
    empty() {
      const accounting = Buffer.alloc(48);
      check(queryJob(job, 1, accounting, accounting.length, null), 'QueryInformationJobObject');
      return accounting.readUInt32LE(40) === 0;
    },
    close() {
      if (target) close(target);
      check(close(job), 'CloseHandle(job)');
    },
  };
}

function validCommand(value: unknown): value is ProcessCommand {
  const string = (item: unknown): item is string => typeof item === 'string' && !item.includes('\0');
  if (typeof value !== 'object' || value === null || !('file' in value) || !('cwd' in value)) return false;
  if (!string(value.file) || !value.file || !string(value.cwd)) return false;
  if ('args' in value && (!Array.isArray(value.args) || !value.args.every(string))) return false;
  if ('windowsVerbatimArguments' in value && typeof value.windowsVerbatimArguments !== 'boolean')
    return false;
  if ('env' in value) {
    if (typeof value.env !== 'object' || value.env === null || Array.isArray(value.env)) return false;
    if (!Object.entries(value.env).every(([key, val]) => string(key) && string(val))) return false;
  }
  return true;
}

let owner: ReturnType<typeof createJob> | undefined;
let timer: NodeJS.Timeout | undefined;
type Phase = 'waiting' | 'starting' | 'running' | 'terminating' | 'draining' | 'finishing' | 'closed';
let phase: Phase = 'waiting';
const carriers = new Set([4, 5, 6]);

function closeCarriers() {
  for (const fd of carriers) {
    closeSync(fd);
    carriers.delete(fd);
  }
}

function closeRunner(code: number) {
  if (phase === 'closed') return;
  phase = 'closed';
  clearInterval(timer);
  process.exitCode = code;
  try {
    owner?.close(); // KILL_ON_JOB_CLOSE also covers IPC or host failure.
  } catch {
    process.exitCode = 1;
  } finally {
    owner = undefined;
    try {
      closeCarriers();
    } catch {
      process.exitCode = 1;
    }
    process.off('message', onMessage);
    if (process.connected) process.disconnect();
  }
}

function send(message: object, finalCode?: number) {
  if (!process.connected || !process.send) return closeRunner(1);
  process.send(message, (error) => {
    if (error) closeRunner(1);
    else if (finalCode !== undefined) closeRunner(finalCode);
  });
}

function fail(error: unknown) {
  if (phase === 'closed' || phase === 'finishing') return;
  phase = 'finishing';
  clearInterval(timer);
  send(
    { type: 'failure', message: error instanceof Error ? error.message : 'Windows process runner failed' },
    1,
  );
}

function confirmEmpty() {
  clearInterval(timer);
  owner?.close();
  owner = undefined;
  phase = 'finishing';
  send({ type: 'empty' }, 0);
}

function poll() {
  if (!owner || (phase !== 'running' && phase !== 'terminating' && phase !== 'draining')) return;
  try {
    if (phase !== 'draining') {
      const code = owner.pollExit();
      if (code === undefined) return;
      const terminate = phase === 'running';
      phase = 'draining';
      send({ type: 'exit', code });
      if (owner.empty()) return confirmEmpty();
      if (terminate) owner.terminate();
    }
    if (owner.empty()) confirmEmpty();
  } catch (error) {
    fail(error);
  }
}

function onMessage(value: unknown) {
  if (phase === 'closed' || phase === 'finishing') return;
  if (typeof value !== 'object' || value === null || !('type' in value))
    return fail(new Error('Invalid runner request'));
  if (value.type === 'terminate') {
    if (phase === 'waiting' || phase === 'starting') {
      send({ type: 'not-started' });
      confirmEmpty();
    } else if (phase === 'running' && owner) {
      phase = 'terminating';
      try {
        owner.terminate();
      } catch (error) {
        fail(error);
      }
    }
    return;
  }
  if (value.type !== 'start' || phase !== 'waiting' || !('command' in value) || !validCommand(value.command))
    return fail(new Error('Invalid runner start request'));
  phase = 'starting';
  const command = value.command;
  setImmediate(() => {
    if (phase !== 'starting') return;
    try {
      owner = createJob(command);
      closeCarriers();
      phase = 'running';
      send({ type: 'started' });
      timer = setInterval(poll, 10);
    } catch (error) {
      fail(error);
    }
  });
}

process.once('disconnect', () => closeRunner(1));
process.on('message', onMessage);
if (!process.connected) closeRunner(1);
