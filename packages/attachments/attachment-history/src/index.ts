import type { Attachments } from '@mini-harness/attachments';
import type { Sessions } from '@mini-harness/sessions';
import type { InputContext } from '@mini-harness/run-hooks';
import { imageMimeType } from '@mini-harness/image-format';
import { addAbortSignal } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type { Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { storedFiles } from '@mini-harness/attachment-references/shared';
import { originals } from '@mini-harness/attachment-references';
import { mountRoutes } from './web.ts';

export default {
  inject: ['harnessSessions'],
  apply(ctx) {
    const sessions: Sessions = ctx.harnessSessions;
    ctx.inject(['harnessRoutes'], (scope) => mountRoutes(scope, sessions));
    ctx.inject(['harnessAttachments'], (scope) => {
      contributeFrontend(scope, 'browser', '@catyugu/mini-harness/attachment-history/frontend/browser');
      const store: Attachments = scope.harnessAttachments;
      scope.on('runs/prepare-input', async (content, { original, signal }: InputContext) => {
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
      scope.on('runs/project-messages', (entries, { sessionId }) =>
        sessions.inspectLog(sessionId, (log) =>
          entries.map((entry) => {
            const { entryId, message } = entry;
            if (!entryId || message.role !== 'user') return entry;
            const files = originals(log.entry(entryId));
            if (!files.length) return entry;
            const images = message.content.filter((part) => part.type === 'image');
            const lines = files.map(({ name, id, mimeType }) => {
              const path = store.stat(id)?.path;
              const inline = imageMimeType.test(mimeType) && images.shift()?.mimeType === mimeType;
              const label = JSON.stringify(name) + (inline ? ' (inline image)' : '');
              return label + ': ' + (path ? JSON.stringify(path) : 'unavailable');
            });
            const text = '\n\nRead-only attachments:\n' + lines.join('\n');
            const content = [...message.content, { type: 'text' as const, text }];
            return { ...entry, message: { ...message, content } };
          }),
        ),
      );
    });
  },
} satisfies Plugin.Object;
