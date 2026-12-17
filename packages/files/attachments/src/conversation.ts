import { addAbortSignal } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type { Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { imageMimeType, storedFiles } from './shared.ts';
import { originalIds } from './references.ts';
import { mountRoutes } from './web.ts';

export default {
  inject: ['harnessSessions'],
  apply(ctx) {
    ctx.inject(['harnessRoutes'], mountRoutes);
    ctx.inject(['harnessAttachments'], (scope) => {
      contributeFrontend(scope, 'browser', '@catyugu/mini-harness/attachments/frontend/browser');
      const store = scope.harnessAttachments;
      scope.on('runs/prepare-input', async (content, { original, signal }) => {
        const images = [];
        for (const { id, name, mimeType } of storedFiles(original)) {
          if (!imageMimeType.test(mimeType)) continue;
          signal.throwIfAborted();
          const source = store.open(id);
          if (!source) throw new DomainError('unavailable', 'Missing image: ' + name);
          const bytes = await buffer(addAbortSignal(signal, source.body));
          images.push({ type: 'image' as const, mimeType, data: bytes.toString('base64') });
        }
        if (images.length) return [...content, ...images];
      });
      scope.on('runs/augment-messages', (entries, { sessionId }) => {
        const paths = new Set<string>();
        ctx.harnessSessions.inspectLog(sessionId, (log) => {
          for (const { entryId } of entries) {
            if (entryId === undefined) continue;
            for (const id of originalIds(log.entry(entryId))) {
              const path = store.stat(id)?.path;
              if (path !== undefined) paths.add(path);
            }
          }
        });
        if (!paths.size) return;
        const text =
          'Read-only original uploads (indexed by content ID). Copy into the workspace before editing:\n' +
          Array.from(paths, (path) => JSON.stringify(path)).join('\n');
        return [{ message: { role: 'user', timestamp: 0, content: [{ type: 'text', text }] } }, ...entries];
      });
    });
  },
} satisfies Plugin.Object;
