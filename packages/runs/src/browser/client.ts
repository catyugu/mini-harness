import type { Context } from 'mini-harness/cordis';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { RunInput, RunRevision, RunSubmission, RetryInput, SendReceipt } from '../api.ts';
import type { RunInfo } from '../shared/run-state.ts';
import type { QueueEntry } from '@mini-harness/sessions/queue';

const path = (id: string) => '/sessions/' + encodeURIComponent(id);

export const sendInput = (ctx: Context, id: string, input: RunSubmission) =>
  browserRequest<SendReceipt>(ctx, path(id) + '/runs', payload('POST', input));

export const reviseInput = (
  ctx: Context,
  id: string,
  input: RunInput & RunRevision & { removedImages: number[] },
) => browserRequest<RunInfo>(ctx, path(id) + '/revise', payload('POST', input));

export const readFailedInput = (ctx: Context, id: string, runId: string, signal: AbortSignal) =>
  browserRequest<RetryInput | null>(ctx, path(id) + '/runs/' + encodeURIComponent(runId) + '/input', {
    signal,
  });

export const stopRun = (ctx: Context, id: string) =>
  browserRequest(ctx, path(id) + '/cancel', payload('POST', {}));

export const readQueue = (ctx: Context, id: string, signal: AbortSignal) =>
  browserRequest<QueueEntry[]>(ctx, path(id) + '/queue', { signal });

export const discardQueuedInput = (ctx: Context, id: string, item?: string) =>
  browserRequest<QueueEntry[]>(ctx, path(id) + '/queue' + (item ? '/' + encodeURIComponent(item) : ''), {
    method: 'DELETE',
  });
