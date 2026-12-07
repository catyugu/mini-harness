import type { Context, Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { RoutePort } from '@mini-harness/transport/routes';
import type { Answer } from '../shared/api.ts';

export const metadata = {
  title: 'Questions Web',
  description: 'Expose conversation questions and accept responses over HTTP.',
  browser: 'packages/questions/src/browser/service.js',
};

export default {
  inject: ['harnessQuestions', 'harnessRoutes', 'harnessChanges'],
  apply(ctx: Context) {
    const { harnessQuestions: questions, harnessChanges: changes } = ctx;
    const routes: RoutePort = ctx.harnessRoutes;
    const path = '/api/sessions/:id/questions';
    ctx.effect(() => changes.register('questions'));
    ctx.effect(() =>
      questions.subscribe((_, request) => changes.invalidate('questions', request.presentation)),
    );
    ctx.effect(() => routes.register('GET', path, ({ params }) => questions.list(params.id)));
    ctx.effect(() =>
      routes.register('POST', path + '/:requestId/answer', async ({ params, body }) => {
        const input = (await body()) as { answers?: Answer[] } | null;
        if (!Array.isArray(input?.answers))
          throw new DomainError('invalid_input', 'Expected a batch of answers');
        return questions.answer(params.id, params.requestId, input.answers);
      }),
    );
    ctx.effect(() =>
      routes.register('POST', path + '/:requestId/decline', ({ params }) =>
        questions.close(params.id, params.requestId, 'declined'),
      ),
    );
  },
} satisfies Plugin.Object;
