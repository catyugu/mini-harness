import type { Context } from 'mini-harness/cordis';
import { browserRequest, data, payload } from '@mini-harness/ui-runtime/http';
import type {
  RevisionInput,
  RunSubmission,
  RetryInput,
} from '@mini-harness/conversation-execution/api';
import type { QueueEntry, RunHistory, RunInfo } from '@mini-harness/conversation-execution/stream';

import type { RunSnapshot } from '../shared/api.ts';

const path = (id: string) => '/sessions/' + encodeURIComponent(id);

export const sendInput = (id: string, input: RunSubmission) =>
  data<{ messageId: string }>(path(id) + '/runs', payload('POST', input));

export const reviseInput = (id: string, input: RevisionInput) =>
  data<RunInfo>(path(id) + '/revise', payload('POST', input));

export const readFailedInput = (ctx: Context, id: string, runId: string, signal: AbortSignal) =>
  browserRequest<RetryInput | null>(ctx, path(id) + '/runs/' + encodeURIComponent(runId) + '/input', {
    signal,
  });

export const stopRun = (id: string, runId: string) =>
  data<{ cancelled: boolean }>(path(id) + '/runs/' + encodeURIComponent(runId) + '/cancel', {
    method: 'POST',
  });

export const readQueue = (ctx: Context, id: string, signal: AbortSignal) =>
  browserRequest<QueueEntry[]>(ctx, path(id) + '/queue', { signal });

export const discardQueuedInput = (id: string, item?: string) =>
  data<QueueEntry[]>(path(id) + '/queue' + (item ? '/' + encodeURIComponent(item) : ''), {
    method: 'DELETE',
  });

export const readProjection = (id: string, signal: AbortSignal) =>
  data<RunSnapshot>(path(id) + '/history', { signal });

export const readHistory = (id: string, leafId: string | null, signal: AbortSignal) =>
  data<RunHistory>(path(id) + '/history?' + new URLSearchParams({ leafId: leafId ?? '' }), { signal });
