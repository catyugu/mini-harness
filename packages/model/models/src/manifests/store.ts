import type { Plugin } from 'mini-harness/cordis';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { isDeepStrictEqual } from 'node:util';
import { applicationResources } from '@mini-harness/plugin-api/scopes';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import { DomainError } from '@mini-harness/platform/errors';
import { ModelStore } from '../server/store.ts';
import { parseConfiguration, type ProviderConfiguration } from '../server/provider-settings.ts';

const Config: StandardSchemaV1<unknown, ProviderConfiguration> = {
  '~standard': {
    version: 1,
    vendor: 'mini-harness',
    validate(value) {
      try {
        return { value: parseConfiguration(value) };
      } catch (error) {
        if (error instanceof DomainError) return { issues: [{ message: error.message }] };
        throw error;
      }
    },
  },
};

const plugin: Plugin.Object<ProviderConfiguration> = {
  Config,
  inject: ['harnessCredentials', 'harnessProfile'],
  provide: ['harnessModelStore'],
  apply(ctx, config) {
    const { path } = entryAddress(ctx.fiber);
    const store = new ModelStore(
      ctx.harnessCredentials,
      config,
      (edit) =>
        ctx.harnessProfile.editConfig(path.at(-1)!, (raw) => {
          const current = parseConfiguration(raw);
          const next = edit(current);
          return isDeepStrictEqual(current, next) ? raw : { ...next };
        }),
      (kind) => {
        void ctx.parallel('models/source-changed', kind).catch((error) => ctx.logger.warn(String(error)));
      },
      (error) => ctx.logger.warn(String(error)),
    );
    ctx.on('internal/update', (next) => store.configure(next as ProviderConfiguration));
    ctx.effect(function* () {
      yield applicationResources(ctx).provide('harnessModelStore', store);
      yield () => store.close();
    });
  },
};

export default plugin;
