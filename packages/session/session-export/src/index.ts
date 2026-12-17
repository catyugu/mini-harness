import type { Context, Plugin } from '@mini-harness/cordis';
import { attachmentReferences } from '@mini-harness/attachment-references';
import { checkedEntry, logHeader } from '@mini-harness/session-jsonl';
import { Check } from 'typebox/value';
import { Type } from 'typebox';
import { HttpError } from '@mini-harness/transport';
import { addAbortSignal } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';

const selection = Type.Object({ ids: Type.Array(Type.String(), { maxItems: 200 }) });

// Escape one JSONL line inside the export's JSON string.
function jsonLine(value: unknown) {
  return JSON.stringify(JSON.stringify(value) + '\n').slice(1, -1);
}

function mountExport(ctx: Context) {
  const sessions = ctx.harnessSessions;
  ctx.harnessRoutes.raw('POST', '/api/sessions/export', async ({ body, response, signal }) => {
    const input = await body();
    if (!Check(selection, input)) throw new HttpError('invalid_input', 'Invalid selection');
    const snapshots = sessions.export(input.ids);
    const store = ctx.get('harnessAttachments');
    const originals = new Map<string, number>();
    for (const { log } of snapshots) {
      for (const id of attachmentReferences(log)) {
        if (originals.has(id)) continue;
        const file = store?.stat(id);
        if (!file || !Number.isSafeInteger(file.size) || file.size < 0)
          throw new HttpError('unavailable', 'Missing original for export: ' + id);
        originals.set(id, file.size);
      }
    }
    async function* document() {
      yield '{"version":5,"exportedAt":' + JSON.stringify(new Date().toISOString()) + ',"sessions":[';
      for (const [index, { record, log }] of snapshots.entries()) {
        yield (index ? ',' : '') + JSON.stringify(record).slice(0, -1) + ',"log":"';
        yield jsonLine(logHeader(record));
        for (const entry of log.entries()) yield jsonLine(checkedEntry(entry));
        yield '"}';
      }
      yield '],"attachments":{';
      let comma = '';
      for (const [id, size] of originals) {
        signal.throwIfAborted();
        const original = store?.open(id);
        if (!original) throw new Error('Original became unavailable during export: ' + id);
        const source = addAbortSignal(signal, original.body);
        try {
          if (original.size !== size) throw new Error('Original size changed during export: ' + id);
          yield comma + JSON.stringify(id) + ':"';
          comma = ',';
          const base64 = new StringDecoder('base64');
          let remaining = size;
          for await (const chunk of source) {
            if (!(chunk instanceof Uint8Array)) throw new Error('Original stream must contain bytes');
            remaining -= chunk.length;
            if (remaining < 0) throw new Error('Original size changed during export: ' + id);
            yield base64.write(chunk);
          }
          if (remaining) throw new Error('Original size changed during export: ' + id);
          yield base64.end() + '"';
        } finally {
          source.destroy();
        }
      }
      yield '}}';
    }
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="mini-harness-sessions.json"',
      'Cache-Control': 'no-store',
    });
    await pipeline(document(), response, { signal });
  });
}

export default {
  inject: ['harnessRoutes', 'harnessSessions'],
  apply: mountExport,
} satisfies Plugin.Object;
