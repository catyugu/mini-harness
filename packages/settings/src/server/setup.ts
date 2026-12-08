import type { Context } from 'mini-harness/cordis';

export function setup(ctx: Context) {
  ctx.effect(() =>
    ctx.harnessRoutes.register('PATCH', '/api/settings', async ({ body, signal }) => {
      await ctx.harnessProfile.update(await body(), signal);
      return ctx.harnessGateway.bootstrap();
    }),
  );
}
