import { contributeFrontend } from '@catyugu/mini-harness/platform/modules';
import { defineConfig } from '@catyugu/mini-harness/platform/config';
import type { Context } from '@catyugu/mini-harness/cordis';
import { ConfigSchema, statusEndpoint } from './web/shared.ts';
export const inject = ['harnessRoutes'];
export const Config = defineConfig(ConfigSchema);
export function apply(ctx: Context, config: { replaceComposer: boolean }) {
  contributeFrontend(ctx, 'browser', './browser-output/browser.js');
  const id = ctx.fiber.entry!.options.id;
  ctx.harnessRoutes.register(statusEndpoint(id), () => ({ replaceComposer: config.replaceComposer }));
}
