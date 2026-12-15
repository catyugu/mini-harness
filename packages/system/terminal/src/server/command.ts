import { mkdtemp, open, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessCommand, ProcessPort } from '@mini-harness/process';
import { decodeOutput, systemAnsiEncoding } from './encoding.ts';

async function capture(
  texts: AsyncIterable<string>,
  limit: number,
  spill: () => Promise<string>,
  write: (text: string) => void,
  abort: () => void,
) {
  let output = '';
  let bytes = 0;
  let overflow: string | undefined;
  let file: FileHandle | undefined;
  let failure: string | undefined;
  const failed = (error: unknown) => {
    abort();
    failure ??= error instanceof Error ? error.message : String(error);
  };
  try {
    for await (let text of texts) {
      write(text);
      if (!file) {
        const size = Buffer.byteLength(text);
        if (size <= limit - bytes) {
          output += text;
          bytes += size;
          continue;
        }
        let end = 0;
        for (const character of text) {
          const length = Buffer.byteLength(character);
          if (bytes + length > limit) break;
          bytes += length;
          end += character.length;
        }
        output += text.slice(0, end);
        text = text.slice(end);
        const path = await spill();
        file = await open(path, 'wx', 0o600);
        overflow = path;
      }
      await file.writeFile(text, 'utf8');
    }
  } catch (error) {
    failed(error);
  } finally {
    await file?.close().catch(failed);
  }
  return { text: output, overflow, failure };
}

const clixml = /#< CLIXML\r?\n<Objs [^>]*>[\s\S]*?<\/Objs>\r?\n?/g;

/**
 * PowerShell serialises records from non-primary streams (progress, warning,
 * information) as a CLIXML block when its output is redirected. The launch
 * preamble silences progress records; drop any block that still arrives so it
 * never reaches the agent as command output. The marker is never part of an
 * ordinary XML or HTML payload.
 */
function stripClixml(text: string) {
  return text.replace(clixml, '');
}

export function createShellRunner(maxOutputBytes: number, legacyEncoding = systemAnsiEncoding()) {
  return async function runShellCommand(
    execution: ProcessPort,
    command: ProcessCommand,
    timeoutMs: number,
    signal?: AbortSignal,
    write?: (text: string, channel: 'stdout' | 'stderr') => void,
  ) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    let reason: 'timeout' | 'cancelled' | undefined;
    function terminate(cause: NonNullable<typeof reason>) {
      reason ??= cause;
      controller.abort();
    }
    const child = execution.start(command, controller.signal);
    const timeout = setTimeout(() => terminate('timeout'), timeoutMs);
    const cancel = () => terminate('cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();

    let temporary: Promise<string> | undefined;
    const spill = async (channel: string) =>
      join(await (temporary ??= mkdtemp(join(tmpdir(), 'mini-harness-output-'))), channel + '.log');
    child.stdin.end();
    const collect = (channel: 'stdout' | 'stderr') =>
      capture(
        decodeOutput(child[channel], legacyEncoding),
        maxOutputBytes,
        () => spill(channel),
        (text) => write?.(text, channel),
        () => controller.abort(),
      );
    const direct = child.finished.then(
      (status) => {
        clearTimeout(timeout);
        // A one-shot shell owns its descendants even after the direct process exits.
        controller.abort();
        return status;
      },
      (error: unknown) => {
        clearTimeout(timeout);
        controller.abort();
        throw error;
      },
    );
    const pending = [
      direct,
      collect('stdout'),
      collect('stderr'),
      child.waitForExit(),
      child.outputComplete,
    ] as const;
    try {
      const [status, stdout, stderr, range, output] = await Promise.allSettled(pending);
      const failed = [range, stdout, stderr, output, status].find(
        (result) =>
          result.status === 'rejected' &&
          !(
            result === status &&
            reason &&
            result.reason instanceof Error &&
            result.reason.name === 'AbortError'
          ),
      );
      const failure =
        failed?.status === 'rejected'
          ? failed.reason instanceof Error
            ? failed.reason.message
            : String(failed.reason)
          : undefined;
      const out = stdout.status === 'fulfilled' ? stdout.value : undefined;
      const err = stderr.status === 'fulfilled' ? stderr.value : undefined;
      const exit = status.status === 'fulfilled' ? status.value : undefined;
      const outputComplete = output.status === 'fulfilled' && output.value;
      return {
        ...exit,
        reason,
        failure: failure ?? out?.failure ?? err?.failure,
        stdout: stripClixml(out?.text ?? ''),
        stderr: stripClixml(err?.text ?? ''),
        stdoutOverflow: out?.overflow,
        stderrOverflow: err?.overflow,
        outputComplete,
        truncated: !outputComplete || Boolean(out?.overflow || err?.overflow || out?.failure || err?.failure),
      };
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  };
}
