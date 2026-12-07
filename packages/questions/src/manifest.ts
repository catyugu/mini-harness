import { Type } from 'typebox';
import type { Context, Plugin } from 'mini-harness/cordis';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import type { SessionChange } from '@mini-harness/sessions/records';
import type {} from '@mini-harness/transport/routes';
import { waitSeconds } from './shared/questions.ts';
import { setupQuestions } from './server/questions.ts';
import { affectsQuestions } from './server/projection.ts';

export const metadata = {
  publicConfig: ['waitSeconds'],
};

export default {
  Config: defineConfig(
    Type.Object({ waitSeconds: Type.Integer(waitSeconds) }, { additionalProperties: false }),
  ),
  inject: [
    'harnessSessions',
    'harnessConversationExecution',
    'harnessTools',
    'harnessRoutes',
    'harnessChanges',
  ],
  apply(ctx: Context) {
    ctx.on('internal/update', () => {});
    const { harnessChanges: changes, harnessRoutes: routes, harnessSessions: sessions } = ctx;
    const invalidate = (id: string) => changes.invalidate('questions', id);
    const questions = setupQuestions(
      ctx,
      () => (ctx.fiber.effectiveConfig as { waitSeconds: number }).waitSeconds,
      invalidate,
    );
    ctx.effect(() => changes.register('questions'));
    ctx.on('conversation/input-restriction-changed', invalidate);
    ctx.on('runs/ended', ({ sessionId, state }) => {
      if (state === 'interrupted') invalidate(sessionId);
    });
    ctx.effect(() => {
      const changed = (event: Event) => {
        const { id, commit, deleted } = (event as CustomEvent<SessionChange>).detail;
        if (deleted) invalidate(id);
        if (!commit || commit.previousLeafId === commit.leafId) return;
        const { entry, previousLeafId } = commit;
        if (entry.type === 'branch-selection' || entry.parentId !== previousLeafId || affectsQuestions(entry))
          invalidate(id);
      };
      sessions.events.addEventListener('change', changed);
      return () => sessions.events.removeEventListener('change', changed);
    });
    ctx.effect(() =>
      routes.register('GET', '/api/sessions/:id/questions', ({ params }) => questions.read(params.id)),
    );
    ctx.effect(() =>
      routes.register('POST', '/api/sessions/:id/questions', async ({ params, body }) => {
        questions.answer(params.id, await body());
        return { ok: true };
      }),
    );
  },
} satisfies Plugin.Object;
