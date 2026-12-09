import type { Context } from 'mini-harness/cordis';
import { assertData } from '@mini-harness/plugin-api/configuration';

export function setup(ctx: Context) {
  ctx.harnessRoutes.register('PATCH', '/api/settings', async ({ body, signal }) => {
    const patches = await body();
    assertData(patches);
    await ctx.harnessProfile.update(patches, signal);
    return ctx.harnessGateway.bootstrap();
  });
}
