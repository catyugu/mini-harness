import { pipeline } from 'node:stream/promises';
import type { Plugin } from '@mini-harness/cordis';
import { HttpError } from '@mini-harness/transport';
import { downloadRoute } from './shared.ts';

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessAttachments'],
  apply(ctx) {
    const { harnessSessions: sessions, harnessRoutes: routes, harnessAttachments: attachments } = ctx;
    const downloads = new Map<AbortController, { id: string; done: Promise<void> }>();
    ctx.effect(() =>
      sessions.registerResources({
        async drain(ids) {
          const selected = new Set(ids);
          await Promise.allSettled(
            [...downloads].flatMap(([controller, download]) => {
              if (!selected.has(download.id)) return [];
              controller.abort();
              return [download.done];
            }),
          );
        },
      }),
    );
    routes.raw('GET', downloadRoute, async ({ params, response, signal }) => {
      const original = attachments.open(params.id, params.attachment);
      if (!original) throw new HttpError('not_found', 'Attachment not found');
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
  },
} satisfies Plugin.Object;
