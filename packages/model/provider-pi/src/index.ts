import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import { scopeOf } from '@mini-harness/scopes';
import { parsePi, type PiConfig } from './server/provider-settings.ts';
import { PiModels } from './server/pi-adapter.ts';
import { PiCredentials } from './server/credentials.ts';
import { ProviderCollection } from './server/provider-administration.ts';

const Config: StandardSchemaV1<unknown, PiConfig> = {
  '~standard': {
    version: 1,
    vendor: 'mini-harness',
    validate(value) {
      try {
        return { value: parsePi(value) };
      } catch (error) {
        if (error instanceof DomainError) return { issues: [{ message: error.message }] };
        throw error;
      }
    },
  },
};

export default {
  Config,
  inject: ['harnessCredentials', 'harnessProfile', 'harnessModels'],
  provide: ['harnessProviderAdministration'],
  async apply(ctx, config) {
    const pi = new PiModels(new PiCredentials(ctx.harnessCredentials));
    const collection = new ProviderCollection(ctx, pi);
    ctx.effect(() => () => pi.credentials.document.idle());
    await collection.update(config);
    ctx.on('internal/update', (next: PiConfig) => collection.update(next));
    if (!scopeOf(ctx)) ctx.provide('harnessProviderAdministration', collection);
  },
} satisfies Plugin.Object<PiConfig>;
