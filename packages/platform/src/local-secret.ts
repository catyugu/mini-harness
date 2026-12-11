import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { writeJson } from './json.ts';

const windows = process.platform === 'win32';
/** A secret the platform stored in the clear because Windows data protection did not answer. */
const unprotectedPrefix = 'unprotected:';
/** The longest a loaded machine may spend starting the protection helper before the call fails. */
const protectionTimeoutMs = 60000;

export class LocalSecretProtectionError extends Error {}

function requirePrivateDirectory(path: string) {
  const directory = lstatSync(path);
  if (
    !directory.isDirectory() ||
    relative(path, realpathSync(path)) ||
    (!windows && (directory.uid !== process.getuid?.() || (directory.mode & 0o022) !== 0))
  )
    throw new Error(
      'MINI_HARNESS_HOME must be owned by the current user and protected against other users writing to it',
    );
}

export async function readLocalSecret(file: string): Promise<string | undefined> {
  requirePrivateDirectory(dirname(file));
  const before = lstatSync(file, { throwIfNoEntry: false });
  if (!before) return;
  if (
    !before.isFile() ||
    before.nlink !== 1 ||
    before.size > 8192 ||
    (!windows && (before.uid !== process.getuid?.() || (before.mode & 0o077) !== 0))
  )
    throw new Error('Local secret must be a private file owned by the current user');
  let handle: number;
  try {
    handle = openSync(file, constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  let stored: string;
  try {
    const actual = fstatSync(handle);
    if (
      actual.ino !== before.ino ||
      actual.dev !== before.dev ||
      actual.size !== before.size ||
      relative(file, realpathSync(file))
    )
      throw new Error('Local secret file changed while opening');
    const parsed: unknown = JSON.parse(readFileSync(handle, 'utf8'));
    if (typeof parsed !== 'string') throw new Error('Invalid local secret');
    stored = parsed;
  } finally {
    closeSync(handle);
  }
  if (stored.startsWith(unprotectedPrefix)) return stored.slice(unprotectedPrefix.length);
  return windows ? (await protectLocal('Unprotect', Buffer.from(stored, 'base64'))).toString('utf8') : stored;
}

export async function writeLocalSecret(file: string, secret: string): Promise<void> {
  requirePrivateDirectory(dirname(file));
  let stored = secret;
  if (windows) {
    try {
      stored = (await protectLocal('Protect', Buffer.from(secret))).toString('base64');
    } catch (error) {
      if (!(error instanceof LocalSecretProtectionError)) throw error;
      warnUnprotected(file, error);
      stored = unprotectedPrefix + secret;
    }
  }
  writeJson(file, stored);
}

let warnedUnprotected = false;

function warnUnprotected(file: string, error: Error) {
  if (warnedUnprotected) return;
  warnedUnprotected = true;
  console.warn(
    'mini-harness: Windows data protection is unavailable (' +
      error.message +
      '). Storing ' +
      file +
      ' in the clear inside its owner-protected directory, the same way Unix stores it.',
  );
}

interface ProtectionAttempt {
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: NodeJS.ErrnoException;
  stdout: string;
  stderr: string;
}

function protectionFailure(
  operation: 'Protect' | 'Unprotect',
  timeout: number,
  attempt: ProtectionAttempt,
): LocalSecretProtectionError | undefined {
  const { status, signal, error, stdout, stderr } = attempt;
  if (error?.code === 'ETIMEDOUT')
    return new LocalSecretProtectionError(
      'Windows ' + operation + ' timed out after ' + timeout + ' ms (ETIMEDOUT)',
    );
  if (error)
    return new LocalSecretProtectionError(
      'Windows ' + operation + ' could not start powershell.exe (' + (error.code ?? error.message) + ')',
    );
  if (status === null)
    return new LocalSecretProtectionError('Windows ' + operation + ' was killed by ' + signal);
  if (status !== 0) {
    const line = stderr
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find(Boolean);
    return new LocalSecretProtectionError(
      'Windows ' + operation + ' exited with status ' + status + (line ? ': ' + line : ''),
    );
  }
  if (!stdout.length) return new LocalSecretProtectionError('Windows ' + operation + ' returned no output');
}

function runProtection(
  operation: 'Protect' | 'Unprotect',
  value: Buffer,
  timeout: number,
): Promise<ProtectionAttempt> {
  const script =
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
    '$ErrorActionPreference = "Stop"; Add-Type -AssemblyName System.Security; ' +
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '$result = [System.Security.Cryptography.ProtectedData]::' +
    operation +
    '($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); ' +
    '[Console]::Out.Write([Convert]::ToBase64String($result))';
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer: NodeJS.Timeout;
    const settle = (attempt: ProtectionAttempt) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(attempt);
    };
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    timer = setTimeout(() => {
      child.kill();
      settle({
        status: null,
        signal: 'SIGTERM',
        error: Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }),
        stdout,
        stderr,
      });
    }, timeout);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.once('error', (error) => settle({ status: null, signal: null, error, stdout, stderr }));
    child.once('close', (status, signal) => settle({ status, signal, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(value.toString('base64'));
  });
}

export async function protectLocal(
  operation: 'Protect' | 'Unprotect',
  value: Buffer,
  timeout = protectionTimeoutMs,
): Promise<Buffer> {
  const attempt = await runProtection(operation, value, timeout);
  const failure = protectionFailure(operation, timeout, attempt);
  if (failure) throw failure;
  return Buffer.from(attempt.stdout, 'base64');
}
