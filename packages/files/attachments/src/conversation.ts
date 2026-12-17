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
      scope.on('runs/project-messages', (entries, { sessionId }) =>
        ctx.harnessSessions.inspectLog(sessionId, (log) =>
          entries.map((entry) => {
            if (entry.entryId === undefined || entry.message.role !== 'user') return entry;
            const original = inputPresentation(log.entry(entry.entryId));
            if (!original) return entry;
            const paths = storedFiles(original)
              .map(({ id }) => store.stat(id)?.path)
              .filter((path) => path !== undefined);
            if (!paths.length) return entry;
            return {
              ...entry,
              prefix: [
                ...(entry.prefix ?? []),
                'Read-only original uploads (indexed by content ID). Copy into the workspace before editing:',
                ...paths.map((path) => JSON.stringify(path)),
              ],
            };
          }),
        ),
      );
    });
  },
} satisfies Plugin.Object;
