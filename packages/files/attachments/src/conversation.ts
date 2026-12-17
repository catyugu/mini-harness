import type { Plugin } from '@mini-harness/cordis';
import { inputPresentation } from '@mini-harness/conversation';
import { DomainError } from '@mini-harness/platform/errors';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { imageMimeType, storedFiles } from './shared.ts';
import { mountRoutes } from './web.ts';

export default {
  inject: ['harnessSessions'],
  apply(ctx) {
    ctx.inject(['harnessRoutes'], mountRoutes);
    ctx.inject(['harnessAttachments'], (scope) => {
      contributeFrontend(scope, 'browser', '@catyugu/mini-harness/attachments/frontend/browser');
      const store = scope.harnessAttachments;
      scope.on('runs/prepare-input', (content, { original, signal }) => {
        const images = storedFiles(original).flatMap((file) => {
          if (!imageMimeType.test(file.mimeType)) return [];
          signal.throwIfAborted();
          const bytes = store.read(file.id);
          if (!bytes) throw new DomainError('unavailable', 'Missing image: ' + file.name);
          return [{ type: 'image' as const, mimeType: file.mimeType, data: bytes.toString('base64') }];
        });
        if (images.length) return [...content, ...images];
      });
      scope.on('runs/augment-messages', (entries, { sessionId }) => {
        const paths = new Set<string>();
        ctx.harnessSessions.inspectLog(sessionId, (log) => {
          for (const { entryId } of entries) {
            if (entryId === undefined) continue;
            const original = inputPresentation(log.entry(entryId));
            if (!original) continue;
            for (const { id } of storedFiles(original)) {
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
