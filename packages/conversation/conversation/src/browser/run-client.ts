import { isRunning, type RunInfo } from '@mini-harness/conversation-execution/stream';
import type { RunEvent } from '@mini-harness/conversation-execution/stream';
import { api, AuthenticationError, data, readEvents, wait } from '@mini-harness/ui-runtime/http';

export async function observeRun(
  id: string,
  run: RunInfo,
  signal: AbortSignal,
  accept: (event: RunEvent) => void,
  connection: (error?: string) => void,
): Promise<RunInfo | undefined> {
  const url = '/sessions/' + id + '/events?run=' + run.id + '&after=';
  let cursor = run.sequence;
  let retries = 0;
  while (!signal.aborted) {
    try {
      const response = await api(url + cursor, { signal });
      if (signal.aborted) return;
      connection();
      let terminal: RunInfo | undefined;
      await readEvents<RunEvent>(response, (event) => {
        if (signal.aborted || (event.sequence <= cursor && event.type !== 'snapshot')) return;
        cursor = event.sequence;
        accept(event);
        if ((event.type === 'run' || event.type === 'snapshot') && !isRunning(event.run))
          terminal = event.run;
      });
      if (terminal) return terminal;
      throw new Error('Run event stream closed before completion.');
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof AuthenticationError) throw error;
      connection(error instanceof Error ? error.message : String(error));
    }
    await wait(Math.min(5000, 500 * ++retries), signal);
    if (signal.aborted) return;
    try {
      const latest = await data<{ run: RunInfo | null }>('/sessions/' + id + '/runs', { signal });
      if (latest.run?.id !== run.id) return;
      if (!isRunning(latest.run)) return latest.run;
    } catch (error) {
      if (error instanceof AuthenticationError) throw error;
    }
  }
}
