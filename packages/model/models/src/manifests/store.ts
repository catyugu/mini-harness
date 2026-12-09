import { isJsExpr, type Plugin } from 'mini-harness/cordis';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { isDeepStrictEqual } from 'node:util';
import { applicationResources } from '@mini-harness/plugin-api/scopes';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import { DomainError } from '@mini-harness/platform/errors';
import { ModelStore } from '../server/store.ts';
import { parseConfiguration, record, type ProviderConfiguration } from '../server/provider-settings.ts';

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

/** Carry unchanged source nodes through a normalized provider edit. */
function editSource(raw: unknown, before: unknown, after: unknown): unknown {
  if (isDeepStrictEqual(before, after)) return raw;
  if (isJsExpr(raw) && before && after && typeof before === 'object' && typeof after === 'object')
    throw new DomainError('conflict', 'Edit the aggregate YAML expression in the Profile file');
  const source = record(raw);
  const previous = record(before);
  const next = record(after);
  if (source && previous && next) {
    const result = { ...source };
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
      if (isDeepStrictEqual(previous[key], next[key])) continue;
      if (next[key] === undefined) delete result[key];
      else result[key] = editSource(source[key], previous[key], next[key]);
    }
    return result;
  }
  if (Array.isArray(raw) && Array.isArray(before) && Array.isArray(after)) {
    // Catalog arrays are ordered by the editor, but each model owns its source definition.
    return after.map((value, index) => {
      const id = record(value)?.id;
      const at = typeof id === 'string' ? before.findIndex((item) => record(item)?.id === id) : index;
      return at < 0 ? value : editSource(raw[at], before[at], value);
    });
  }
  return after;
}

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
          const fiber = ctx.fiber;
          const current = (
            isDeepStrictEqual(raw, fiber.rawConfig) ? fiber.effectiveConfig : fiber.resolveConfig(raw)
          ) as ProviderConfiguration;
          return editSource(raw, current, edit(current)) as Record<string, unknown>;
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
