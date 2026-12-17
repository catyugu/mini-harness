import { pipeline } from 'node:stream/promises';
import type { Context } from '@mini-harness/cordis';
import { inputPresentation } from '@mini-harness/conversation';
import { exportHistory, sessionLogVersion } from '@mini-harness/sessions/jsonl';
import { defineProjection } from '@mini-harness/sessions/projection';
import { Check, Type } from '@mini-harness/transport/endpoint';
import { HttpError } from '@mini-harness/transport';
import { downloadRoute, storedFiles } from './shared.ts';

const selection = Type.Object({ ids: Type.Array(Type.String(), { maxItems: 200 }) });

// All committed input records authorize retrieval, including off-branch and queued inputs.
const references = defineProjection({
  source: 'log',
  initial: () => new Set<string>(),
  apply(ids, entry) {
    const original = inputPresentation(entry);
    if (original) for (const file of storedFiles(original)) ids.add(file.id);
  },
  view: (ids): ReadonlySet<string> => ids,
});

export function mountRoutes(ctx: Context) {
  const sessions = ctx.harnessSessions;
  ctx.harnessRoutes.raw('POST', '/api/sessions/export', async ({ body, response }) => {
    const input = await body();
    if (!Check(selection, input)) throw new HttpError('invalid_input', 'Invalid selection');
    const store = ctx.get('harnessAttachments');
    const document = {
      version: sessionLogVersion,
      exportedAt: new Date().toISOString(),
      sessions: sessions.export(input.ids).map(({ record, log }) => {
        const attachments = Object.fromEntries(
          Array.from(references(log), (id) => {
            const bytes = store?.read(id);
            if (!bytes) throw new HttpError('unavailable', 'Missing original for export: ' + id);
            return [id, bytes.toString('base64')];
          }),
        );
        return { ...record, log: exportHistory(record, log.entries()), attachments };
      }),
    };
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="mini-harness-sessions.json"',
      'Cache-Control': 'no-store',
    });
    response.end(JSON.stringify(document, null, 2));
  });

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
    if (!sessions.inspectLog(params.id, (log) => references(log).has(params.attachment)))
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
