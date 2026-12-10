import { isRunning, type RunInfo, type RunEvent } from '@mini-harness/conversation-execution/stream';
import { conversationEndpoints } from '@mini-harness/conversation/endpoints';
import { executionEndpoints } from '@mini-harness/conversation-execution/endpoints';
import { RemoteError, wait } from '@mini-harness/ui-runtime/http';
import { call, stream } from '@mini-harness/ui-runtime/remote';

export async function observeRun(
  id: string,
  run: RunInfo,
  signal: AbortSignal,
  accept: (event: RunEvent) => void,
  connection: (error?: unknown) => void,
) {
  let cursor = run.sequence;
  let retries = 0;
  while (!signal.aborted) {
    let complete = false;
    let gap = false;
    try {
      for await (const event of stream(
        conversationEndpoints.events,
        { id, run: run.id, after: cursor },
        signal,
      )) {
        signal.throwIfAborted();
        connection();
        if (event.sequence <= cursor) continue;
        if (event.type !== 'snapshot' && event.sequence !== cursor + 1) {
          gap = true;
          break;
        }
        accept(event);
        cursor = event.sequence;
        if (event.type === 'run' || event.type === 'snapshot') complete = !isRunning(event.run);
      }
      if (complete) return;
      if (gap) {
        // A gap cannot be applied to the old baseline. Reacquire a complete snapshot.
        const snapshot = await call(conversationEndpoints.snapshot, { id }, signal);
        if (snapshot.run?.id !== run.id) return;
        const sequence = snapshot.run.sequence;
        accept({ ...snapshot, type: 'snapshot', run: snapshot.run, sequence });
        cursor = sequence;
        if (!isRunning(snapshot.run)) return;
        continue;
      }
      connection(new RemoteError('network_error', 'Run event stream disconnected.', 0));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof RemoteError && error.status === 401) throw error;
      connection(error);
    }
    await wait(Math.min(5000, 500 * ++retries), signal);
    if (signal.aborted) return;
    try {
      const latest = await call(executionEndpoints.current, { id }, signal);
      if (latest.run?.id !== run.id || !isRunning(latest.run)) return;
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof RemoteError && error.status === 401) throw error;
      connection(error);
    }
  }
}
