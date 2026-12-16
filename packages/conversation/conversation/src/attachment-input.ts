import type { Plugin } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { HttpError } from '@mini-harness/transport';
import { sessionFiles } from '@mini-harness/sessions/attachments';
import { mountDrafts } from '@mini-harness/attachments/drafts';
import { contentKey } from '@mini-harness/attachments/shared';
import { attachmentImages, attachmentPrompt } from '@mini-harness/attachments/input';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { isUserRecord, transcriptMessage } from './transcript.ts';

export default {
  inject: ['harnessRoutes', 'harnessSessions', 'harnessWorkspaces', 'harnessAttachments'],
  apply(ctx) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/conversation/frontend/browser/attachments');
    const sessions = ctx.harnessSessions;
    const workspaces: WorkspacePort = ctx.harnessWorkspaces;
    const originals = (id: string) => sessionFiles(ctx, id);
    const drafts = mountDrafts(ctx, {
      check({ sessionId, workspaceId, sourceEntryId }) {
        if (sessionId) {
          if (sessions.assertAvailable(sessionId).workspaceId !== workspaceId)
            throw new HttpError('forbidden', 'Wrong conversation workspace');
        } else if (!workspaceId || sourceEntryId) {
          throw new HttpError('invalid_input', 'A workspace is required');
        }
        using _workspace = workspaceId === null ? undefined : workspaces.retain(workspaceId);
      },
      saved(id, entry) {
        const saved = sessions.entry(id, entry);
        const record = saved && transcriptMessage(saved);
        if (isUserRecord(record)) return record.presentation;
      },
      present: () => new Set(sessions.list().map(({ id }) => id)),
      originals,
    });
    ctx.on('workspaces/changed', () =>
      drafts.removeWorkspaces(new Set(workspaces.list().map(({ id }) => id))),
    );
    ctx.effect(() => sessions.registerResources({ drain: drafts.drain }));
    ctx.on('conversation/compose', (key, reference, { draftId, request, ...target }) =>
      key === contentKey ? drafts.claim(reference, target, draftId, request) : undefined,
    );
    ctx.on('runs/prepare-request', (request, { sessionId }) => {
      const prompt = attachmentPrompt(originals(sessionId));
      if (prompt)
        return { ...request, systemPrompt: [request.systemPrompt, prompt].filter(Boolean).join('\n\n') };
    });
    ctx.on('runs/prepare-input', (content, { sessionId, original, signal }) => {
      const images = attachmentImages(originals(sessionId), original, signal);
      if (images.length) return [...content, ...images];
    });
  },
} satisfies Plugin.Object;
