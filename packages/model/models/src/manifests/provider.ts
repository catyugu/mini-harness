import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { parseProvider, type ProviderConfig } from '../server/provider-settings.ts';
import { Provider } from '../server/provider.ts';

const Config: StandardSchemaV1<unknown, ProviderConfig> = {
  '~standard': {
    version: 1,
    vendor: 'mini-harness',
    validate(value) {
      try {
        return { value: parseProvider(value) };
      } catch (error) {
        if (error instanceof DomainError) return { issues: [{ message: error.message }] };
        throw error;
      }
    },
  },
};

export default {
  Config,
  inject: ['harnessPiModels', 'harnessModels', 'harnessProviderAdministration', 'harnessCredentials'],
  apply(ctx, config) {
    const pi = ctx.harnessPiModels;
    const catalog = pi.create(config);
    const provider = new Provider(
      catalog,
      config,
      pi.credentials,
      () => {
        void ctx.parallel('models/source-changed', 'auth').catch((error) => ctx.logger.warn(String(error)));
      },
      (error) => ctx.logger.warn(String(error)),
    );
    ctx.effect(() => () => provider.close());
    ctx.harnessProviderAdministration.register(ctx, provider);
    ctx.harnessModels.register(provider, pi.adapter(catalog), -1);
  },
} satisfies Plugin.Object<ProviderConfig>;
