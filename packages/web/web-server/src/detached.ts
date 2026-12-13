import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { requestInstance } from '@mini-harness/host';
import type { Paths } from '@mini-harness/platform';

/** Launch only after the current invocation has released the instance lock. */
export async function detachWeb(argv: readonly string[], paths: Paths) {
  const log = join(paths.home, 'server.log');
  const output = openSync(log, 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, argv, {
      cwd: paths.cwd,
      env: { ...process.env, MINI_HARNESS_HOME: paths.home, MINI_HARNESS_WEB_BACKGROUND: '1' },
      detached: true,
      stdio: ['ignore', output, output],
      windowsHide: true,
    });
  } finally {
    closeSync(output);
  }
  try {
    await once(child, 'spawn');
    const deadline = Date.now() + 30000;
    while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
      const status = await requestInstance(paths.home, 'status');
      if (status && status.pid === child.pid && status.phase === 'running') {
        console.log('mini-harness started independently (PID ' + child.pid + ')');
        for (const detail of status.details) console.log(detail);
        return;
      }
      await sleep(100);
    }
    const reason = child.exitCode ?? child.signalCode ?? 'startup timed out';
    throw new Error('Detached Web process did not become ready (' + reason + '). See ' + log);
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    child.unref();
  }
}
