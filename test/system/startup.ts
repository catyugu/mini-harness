import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Report only the new child output, preserving the launch error even if reading the log fails. */
export async function withStartupDiagnostics<T>(home: string, start: () => Promise<T>): Promise<T> {
  const path = join(home, 'server.log');
  let offset: number | undefined;
  try {
    offset = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
  } catch {
    // Diagnostics are supplementary to the startup result.
  }
  try {
    return await start();
  } catch (error) {
    try {
      if (offset !== undefined) {
        let log = readFileSync(path).subarray(offset).toString('utf8');
        for (const [key, value] of Object.entries(process.env)) {
          if (value && /token|secret|password|credential|api[_-]?key|auth/i.test(key))
            log = log.replaceAll(value, '[redacted]');
        }
        log = log
          .replace(/\b[a-f0-9]{64}\b/gi, '[redacted]')
          .replace(/\bBearer\s+[^\s"'\\]+/gi, 'Bearer [redacted]')
          .replace(
            /((?:token|secret|password|credential|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
            '$1[redacted]',
          )
          .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@');
        if (log.trim()) console.error('Detached child startup log:', log);
      }
    } catch {
      // A missing or unreadable log must not replace the original exception.
    }
    throw error;
  }
}
