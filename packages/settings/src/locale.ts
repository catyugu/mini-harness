import type { Context } from '@catyugu/mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { defineConfig } from '@mini-harness/platform/config';
import { LocaleConfigSchema } from './index.ts';

/** Preferences are persisted by the Profile editor in Harness Home. */
export const Config = defineConfig({ ...LocaleConfigSchema, 'x-config-target': 'home' });
export function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-locale/frontend/web');
}
