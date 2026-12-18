import { contributeFrontend } from '@catyugu/mini-harness/frontend-contribution';
import { defineConfig } from '@catyugu/mini-harness/config-schema';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import { ConfigSchema, statusEndpoint } from './shared.ts';

export const inject = ['harnessRoutes'];
export const Config = defineConfig(ConfigSchema);

export function apply(ctx: Context, config: { replaceComposer: boolean }) {
  contributeFrontend(ctx, 'browser', './browser/browser.js');
  const id = ctx.fiber.entry!.options.id;
  const routes: RoutePort = ctx.harnessRoutes;
  routes.register(statusEndpoint(id), () => ({ replaceComposer: config.replaceComposer }));
}
