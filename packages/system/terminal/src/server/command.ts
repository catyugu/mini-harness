import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessCommand, ProcessPort } from '@mini-harness/process/api';
import { decodeOutput, systemAnsiEncoding } from './encoding.ts';

async function capture(
  texts: AsyncIterable<string>,
  limit: number,
  spill: () => Promise<string>,
  write?: (text: string) => void,
) {
  let output = '';
  let bytes = 0;
  let overflow: string | undefined;
  let file: FileHandle | undefined;
  try {
    for await (let text of texts) {
      write?.(text);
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
        overflow = await spill();
        file = await open(overflow, 'wx', 0o600);
      }
      await file.writeFile(text, 'utf8');
    }
    return { text: output, overflow };
  } finally {
    await file?.close();
  }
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
      );
    const pending = [child.finished, collect('stdout'), collect('stderr')] as const;
    try {
      const [status, stdout, stderr] = await Promise.all(pending);
      return {
        ...status,
        reason,
        stdout: stripClixml(stdout.text),
        stderr: stripClixml(stderr.text),
        stdoutOverflow: stdout.overflow,
        stderrOverflow: stderr.overflow,
        truncated: Boolean(stdout.overflow || stderr.overflow),
      };
    } catch (error) {
      controller.abort();
      await Promise.allSettled(pending);
      if (temporary) {
        const directory = await temporary.catch(() => undefined);
        if (directory) await rm(directory, { recursive: true, force: true });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  };
}
