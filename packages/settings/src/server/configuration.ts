import { DomainError } from '@mini-harness/platform/errors';
import { assertData } from '@mini-harness/plugin-api/configuration';
import { configurationFields } from '@mini-harness/plugin-api/config-schema';
import { entryAddress } from '@mini-harness/plugin-api/entry-address';
import { ValidationError, type Context } from '@catyugu/mini-harness/cordis';
import { isJsExpr } from '@catyugu/mini-harness/cordis-loader';
import type { ConfigSnapshot, ConfigTarget } from '@mini-harness/transport/configuration';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || isJsExpr(value))
    throw new DomainError('invalid_input', 'Configuration must be a mapping');
  return Object.fromEntries(Object.entries(value));
}

function owner(ctx: Context, id: string, target: ConfigTarget) {
  const entry = ctx.harnessLoader.get(id);
  if (!entry?.module?.plugin?.Config)
    throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const schema = entry.module.plugin.Config;
  const jsonSchema: unknown = 'jsonSchema' in schema ? schema.jsonSchema : undefined;
  const publicFields = configurationFields(jsonSchema);
  if (!publicFields.length) throw new DomainError('not_found', 'Plugin has no public configuration');
  if (
    jsonSchema &&
    typeof jsonSchema === 'object' &&
    'x-config-target' in jsonSchema &&
    jsonSchema['x-config-target'] !== target
  )
    throw new DomainError(
      'invalid_input',
      'Configuration belongs to ' + String(jsonSchema['x-config-target']),
    );
  const sourceId = entry.fiber ? entryAddress(entry.fiber).path.at(-1)! : entry.options.id.split('/').at(-1)!;
  return { entry, sourceId, publicFields, editableFields: configurationFields(jsonSchema, true) };
}

const select = (value: unknown, fields: readonly string[]) => {
  const source = record(value);
  return Object.fromEntries(Object.entries(source).filter(([key]) => fields.includes(key)));
};

export function readConfiguration(
  ctx: Context,
  id: string,
  target: ConfigTarget = 'profile',
): ConfigSnapshot {
  const { entry, sourceId, publicFields, editableFields } = owner(ctx, id, target);
  const state = ctx.harnessProfile.configuration(sourceId, target);
  const active = Boolean(entry.active && entry.fiber);
  let inherited: Record<string, unknown> | null = null;
  if (active) {
    try {
      inherited = select(entry.fiber!.resolveConfig(state.inherited), publicFields);
    } catch {
      // A target-owned declaration can require fields that do not exist without its override.
    }
  }
  let reason: ConfigSnapshot['reason'];
  if (!active) reason = { code: 'owner_unavailable' };
  else if (!state.editable) reason = { code: 'readonly', ...(state.reason ? { detail: state.reason } : {}) };
  else if (!editableFields.length) reason = { code: 'readonly' };
  return {
    config: select(active ? entry.fiber!.effectiveConfig : state.config, publicFields),
    inherited,
    override:
      state.override === null || isJsExpr(state.override) ? null : select(state.override, publicFields),
    version: state.version,
    editable: active && state.editable && editableFields.length > 0,
    ...(reason ? { reason } : {}),
  };
}

/** Public edits replace the public subset while private source fields stay untouched. */
export async function saveConfiguration(
  ctx: Context,
  id: string,
  version: string,
  config: Record<string, unknown> | null,
  target: ConfigTarget = 'profile',
  signal?: AbortSignal,
): Promise<ConfigSnapshot> {
  const { entry, sourceId, editableFields } = owner(ctx, id, target);
  if (!entry.active || !entry.fiber) throw new DomainError('unavailable', 'Configuration owner is inactive');
  if (!editableFields.length) throw new DomainError('conflict', 'Configuration is read-only');
  if (config !== null) {
    assertData(config);
    if (Object.keys(config).some((key) => !editableFields.includes(key)))
      throw new DomainError('invalid_input', 'Configuration contains private or read-only fields');
  }
  const source = ctx.harnessProfile.configuration(sourceId, target);
  const current = isJsExpr(source.config) ? record(entry.fiber.effectiveConfig) : record(source.config);
  const restoreRow = config === null && Object.keys(current).every((key) => editableFields.includes(key));
  await ctx.harnessProfile.editConfig(
    sourceId,
    (raw) => {
      if (isJsExpr(raw))
        throw new DomainError('conflict', 'Edit the configuration expression in its source file');
      const next = Object.fromEntries(
        Object.entries(record(raw)).filter(([key]) => !editableFields.includes(key)),
      );
      const values =
        config === null
          ? select(ctx.harnessProfile.configuration(sourceId, target).inherited, editableFields)
          : config;
      Object.assign(next, values);
      // Validate the complete candidate, including private values, in the Loader transaction.
      try {
        entry.fiber!.resolveConfig(next);
      } catch (error) {
        if (ValidationError.is(error))
          throw new DomainError('invalid_input', error.message, { cause: error });
        throw error;
      }
      return next;
    },
    signal,
    { version, target, restore: restoreRow },
  );
  return readConfiguration(ctx, id, target);
}
