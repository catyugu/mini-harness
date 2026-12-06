import { defineConfig } from 'mini-harness/configuration';
import type { Context } from 'mini-harness/cordis';
import type { RoutePort } from 'mini-harness/transport';

export const inject = ['harnessRoutes'];

export const metadata = { publicConfig: ['replaceComposer'] };

export const Config = defineConfig({
  type: 'object',
  properties: {
    replaceComposer: {
      type: 'boolean',
      default: false,
    },
  },
  additionalProperties: false,
});

export function apply(ctx: Context, config: { replaceComposer: boolean }) {
  const routes: RoutePort = ctx.harnessRoutes;
  const id = ctx.fiber.entry?.options.id;
  if (!id) throw new Error('Example panel requires a Profile entry');
  ctx.effect(() =>
    routes.register('GET', '/api/extensions/' + encodeURIComponent(id) + '/status', () => ({
      replaceComposer: config.replaceComposer,
    })),
  );
}
