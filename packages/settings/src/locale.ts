import { defineConfig } from '@mini-harness/platform/config';
import { LocaleConfigSchema } from './index.ts';

/** Preferences are persisted by the Profile editor in Harness Home. */
export const Config = defineConfig({ ...LocaleConfigSchema, 'x-config-target': 'home' });
export function apply() {}

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/locale/client',
  },
};
