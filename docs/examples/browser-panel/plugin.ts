import { defineConfig } from '@catyugu/mini-harness/plugin-api/configuration';
import type { Context } from '@catyugu/mini-harness/cordis';
import { ConfigSchema, statusEndpoint } from './web/shared.ts';
export const inject = ['harnessRoutes'];
export const Config = defineConfig(ConfigSchema);
export function apply(ctx: Context, config: { replaceComposer: boolean }) {
  const id = ctx.fiber.entry!.options.id;
  ctx.harnessRoutes.register(statusEndpoint(id), () => ({ replaceComposer: config.replaceComposer }));
}
