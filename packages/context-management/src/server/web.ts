import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import type { SessionChange } from '@mini-harness/sessions/records';
import type { RoutePort } from '@mini-harness/transport/routes';

export const metadata: PluginInfo = {
  title: 'Context Management Web',
  description: 'Expose context management in the Web application.',
  browser: 'packages/context-management/src/browser/setup.js',
  browserStyles: ['packages/context-management/src/browser/style.css'],
};

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessContextManagement', 'harnessSessions'],
  apply: setupRoutes,
} satisfies Plugin.Object;

function setupRoutes(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessContextManagement: context, harnessSessions: sessions } = ctx;
  ctx.effect(() => changes.register('context-management'));
  ctx.on('loader/settled', () => changes.invalidate('context-management'));
  ctx.effect(() => {
    const changed = (event: Event) => {
      if (event instanceof CustomEvent) {
        const { id, commit } = (event as CustomEvent<SessionChange>).detail;
        if (commit) changes.invalidate('context-management', id);
      }
    };
    sessions.events.addEventListener('change', changed);
    return () => sessions.events.removeEventListener('change', changed);
  });
  ctx.effect(() =>
    routes.register('POST', '/api/sessions/:id/compact', async ({ params }) => ({
      compacted: await context.compact(params.id),
    })),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/sessions/:id/context', ({ params }) => context.inspect(params.id)),
  );
  ctx.effect(() =>
    routes.register('PUT', '/api/sessions/:id/context', async ({ params, body }) => {
      context.configure(params.id, await body());
      return { ok: true };
    }),
  );
}
