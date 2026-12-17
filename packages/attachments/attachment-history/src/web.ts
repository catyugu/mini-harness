import { pipeline } from 'node:stream/promises';
import type { Context } from '@mini-harness/cordis';
import { HttpError } from '@mini-harness/transport';
import { downloadRoute } from '@mini-harness/attachment-references/shared';
import { attachmentReferences } from '@mini-harness/attachment-references';

import type { Sessions } from '@mini-harness/sessions';

export function mountRoutes(ctx: Context, sessions: Sessions) {
  const downloads = new Map<AbortController, { id: string; done: Promise<void> }>();
  async function drain(ids: readonly string[]) {
    const selected = new Set(ids);
    await Promise.allSettled(
      [...downloads].flatMap(([controller, download]) => {
        if (!selected.has(download.id)) return [];
        controller.abort();
        return [download.done];
      }),
    );
  }
  ctx.harnessRoutes.raw('GET', downloadRoute, async ({ params, response, signal }) => {
    sessions.assertAvailable(params.id);
    if (!sessions.inspectLog(params.id, (log) => attachmentReferences(log).has(params.attachment)))
      throw new HttpError('not_found', 'Attachment not found');
    const original = ctx.get('harnessAttachments')?.open(params.attachment);
    if (!original) throw new HttpError('unavailable', 'Original file unavailable');
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': original.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const controller = new AbortController();
    const done = pipeline(original.body, response, {
      signal: AbortSignal.any([controller.signal, signal]),
    });
    downloads.set(controller, { id: params.id, done });
    try {
      await done;
    } finally {
      downloads.delete(controller);
    }
  });
  ctx.effect(() => sessions.registerResources({ drain }));
}
