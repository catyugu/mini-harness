import { AuthenticationError, stream, wait } from '@mini-harness/transport/client';
import { changesEndpoint, type ProjectionNotice } from './shared.ts';
/** The transport owns the connection and retry policy; consumers own notice handling. */
export async function observeChanges(
  signal: AbortSignal,
  dispatch: (notice: ProjectionNotice) => void | Promise<void>,
  disconnected?: () => void | Promise<void>,
) {
  let backoff = 300;
  while (!signal.aborted) {
    try {
      const connectedAt = performance.now();
      for await (const event of stream(changesEndpoint, {}, signal)) await dispatch(event);
      if (performance.now() - connectedAt > 10000) backoff = 300;
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof AuthenticationError) {
        await disconnected?.();
        throw error;
      }
    }
    if (!signal.aborted) await disconnected?.();
    await wait(backoff, signal);
    backoff = Math.min(5000, backoff * 2);
  }
}
