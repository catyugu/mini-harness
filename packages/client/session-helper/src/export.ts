import type { Context, Plugin } from '@mini-harness/cordis';
import { attachmentReferences } from '@mini-harness/attachments/references';
import { exportHistory, sessionLogVersion } from '@mini-harness/sessions/jsonl';
import { Check, Type } from '@mini-harness/transport/endpoint';
import { HttpError } from '@mini-harness/transport';

const selection = Type.Object({ ids: Type.Array(Type.String(), { maxItems: 200 }) });

function mountExport(ctx: Context) {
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
          Array.from(attachmentReferences(log), (id) => {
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
}

export default {
  inject: ['harnessRoutes', 'harnessSessions'],
  apply: mountExport,
} satisfies Plugin.Object;
