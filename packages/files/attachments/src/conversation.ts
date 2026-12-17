import { isDeepStrictEqual } from 'node:util';
import type { Plugin } from '@mini-harness/cordis';
import { transcriptMessage } from '@mini-harness/conversation';
import { modelContext } from '@mini-harness/conversation/model-context';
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
      scope.on('runs/project-messages', (messages, { sessionId }) => {
        // Projection also runs on proposed compaction suffixes. Match cloned source messages,
        // not just the session or even the selected branch.
        const candidates = new Map<number, typeof messages>();
        for (const item of messages) {
          if (item.role !== 'user') continue;
          const group = candidates.get(item.timestamp);
          if (group) group.push(item);
          else candidates.set(item.timestamp, [item]);
        }
        const ids = new Set<string>();
        ctx.harnessSessions.inspectLog(sessionId, (log) => {
          for (const { entryId, message } of modelContext(log).entries) {
            if (message.role !== 'user') continue;
            const presentation = transcriptMessage(log.entry(entryId))?.presentation;
            if (!presentation) continue;
            const files = storedFiles(presentation);
            if (
              files.length &&
              candidates.get(message.timestamp)?.some((item) => isDeepStrictEqual(item, message))
            )
              for (const file of files) ids.add(file.id);
          }
        });
        const paths = Array.from(ids, (id) => store.stat(id)?.path).filter((path) => path !== undefined);
        if (!paths.length) return;
        const text =
          'Read-only original uploads (indexed by content ID). Copy into the workspace before editing:\n' +
          paths.map((path) => JSON.stringify(path)).join('\n');
        // A separate text contribution keeps the original multimodal messages intact.
        return [{ role: 'user', timestamp: 0, content: [{ type: 'text', text }] }, ...messages];
      });
    });
  },
} satisfies Plugin.Object;
