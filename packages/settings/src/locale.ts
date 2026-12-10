import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { LocaleConfigSchema } from './shared/config.ts';

/** Preferences are persisted by the Profile editor in Harness Home. */
export const Config = defineConfig({ ...LocaleConfigSchema, 'x-config-target': 'home' });
export function apply() {}
