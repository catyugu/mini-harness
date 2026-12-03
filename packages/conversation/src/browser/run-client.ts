import { isRunning, type RunInfo } from '@mini-harness/runs/run-state';
import type { RunEvent } from '@mini-harness/runs/stream';
import { api, AuthenticationError, data, readEvents, wait } from '@mini-harness/ui-runtime/http';
import type { RunSnapshot } from '../shared/api.ts';

export const readProjection = (id: string, signal: AbortSignal) =>
  data<RunSnapshot>('/sessions/' + id + '/history', { signal });

export async function observeRun(
  id: string,
  run: RunInfo,
  signal: AbortSignal,
  accept: (event: RunEvent) => void,
  connection: (reconnecting: boolean) => void,
) {
  const url = '/sessions/' + id + '/events?run=' + run.id + '&after=';
  let cursor = run.sequence;
  let retries = 0;
  while (!signal.aborted) {
    try {
      const response = await api(url + cursor, { signal });
      if (signal.aborted) return;
      connection(false);
      let ended = false;
      await readEvents<RunEvent>(response, (event) => {
        if (signal.aborted || (event.sequence <= cursor && event.type !== 'snapshot')) return;
        cursor = event.sequence;
        accept(event);
        if (event.type === 'run' || event.type === 'snapshot') ended = !isRunning(event.run);
      });
      if (ended) return;
    } catch (error) {
      if (error instanceof AuthenticationError) throw error;
    }
    if (signal.aborted) return;
    connection(true);
    await wait(Math.min(5000, 500 * ++retries), signal);
    if (signal.aborted) return;
    try {
      const latest = await data<{ run: RunInfo | null }>('/sessions/' + id + '/runs', { signal });
      if (latest.run?.id !== run.id || !isRunning(latest.run)) return;
    } catch (error) {
      if (error instanceof AuthenticationError) throw error;
    }
  }
}
