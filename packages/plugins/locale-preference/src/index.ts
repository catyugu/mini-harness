import type { Static } from '@mini-harness/transport/shared';
import type { Context } from '@mini-harness/cordis';
import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { defineConfig } from '@mini-harness/plugin-config';
import { LocaleConfigSchema } from './shared.ts';

/** Preferences are persisted by the Profile editor in Harness Home. */
const Config = defineConfig({ ...LocaleConfigSchema, 'x-config-target': 'home' });
type Preference = Readonly<Static<typeof LocaleConfigSchema>>;
declare module '@mini-harness/cordis' {
  interface Context {
    /** The active Host preference. Absence does not imply a browser language. */
    harnessLocale: Preference;
  }
}
const provide = ['harnessLocale'];
function apply(ctx: Context, config: Preference) {
  ctx.provide('harnessLocale', config);
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/client-locale/frontend/browser');
}

export default { Config, provide, apply };
