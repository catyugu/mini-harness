import type { Plugin } from '@catyugu/mini-harness/cordis';
import { applicationResources } from '@mini-harness/scopes';
import { PiModels } from './pi-adapter.ts';
import { PiCredentials } from './credentials.ts';
import { ProviderAdministration } from './provider-administration.ts';

export default {
  inject: ['harnessCredentials', 'harnessProfile'],
  provide: ['harnessPiModels', 'harnessProviderAdministration'],
  apply(ctx) {
    const credentials = new PiCredentials(ctx.harnessCredentials);
    const pi = new PiModels(credentials);
    applicationResources(ctx).provide('harnessPiModels', pi);
    applicationResources(ctx).provide('harnessProviderAdministration', new ProviderAdministration(ctx, pi));
    ctx.effect(() => () => credentials.close());
  },
} satisfies Plugin.Object;
