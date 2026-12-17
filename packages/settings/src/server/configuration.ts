import { DomainError } from '@mini-harness/operation-error';
import { filterKeys } from '@mini-harness/cosmokit';
import { assertData } from '@mini-harness/cordis-include/profile';
import { configurationFields } from '@mini-harness/plugin-config';
import { entryAddress } from '@mini-harness/scopes';
import { ValidationError, type Context } from '@mini-harness/cordis';
import { isJsExpr } from '@mini-harness/cordis-loader';
import type { ConfigSnapshot, ConfigTarget } from '@mini-harness/plugin-configuration/shared';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || isJsExpr(value))
    throw new DomainError('invalid_input', 'Configuration must be a mapping');
  return Object.fromEntries(Object.entries(value));
}

function owner(ctx: Context, id: string, target: ConfigTarget) {
  const entry = ctx.harnessLoader.get(id);
  if (!entry?.module?.plugin?.Config)
    throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const fields = configurationFields(entry.module.plugin.Config);
  if (!fields?.publicFields.size) throw new DomainError('not_found', 'Plugin has no public configuration');
  if (fields.target && fields.target !== target)
    throw new DomainError('invalid_input', 'Configuration belongs to ' + fields.target);
  const sourceId = entry.fiber ? entryAddress(entry.fiber).path.at(-1)! : entry.options.id.split('/').at(-1)!;
  const editableFields = new Set<string>();
  for (const [name, field] of fields.publicFields) if (field['x-editable'] === true) editableFields.add(name);
  return { entry, sourceId, publicFields: fields.publicFields, editableFields };
}

const select = (value: unknown, fields: Pick<ReadonlySet<string>, 'has'>) =>
  filterKeys(record(value), (key) => fields.has(key));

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
  else if (!editableFields.size) reason = { code: 'readonly' };
  return {
    config: select(active ? entry.fiber!.effectiveConfig : state.config, publicFields),
    inherited,
    override:
      state.override === null || isJsExpr(state.override) ? null : select(state.override, editableFields),
    version: state.version,
    editable: !reason,
    ...(reason ? { reason } : {}),
  };
}

/** Only the editable override is round-tripped. Private and read-only source values stay in the Profile. */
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
  if (!editableFields.size) throw new DomainError('conflict', 'Configuration is read-only');
  if (config !== null) {
    assertData(config);
    if (Object.keys(config).some((key) => !editableFields.has(key)))
      throw new DomainError('invalid_input', 'Configuration contains private or read-only fields');
  }
  const source = ctx.harnessProfile.configuration(sourceId, target);
  const current = isJsExpr(source.config) ? record(entry.fiber.effectiveConfig) : record(source.config);
  const restoreRow = config === null && Object.keys(current).every((key) => editableFields.has(key));
  await ctx.harnessProfile.editConfig(
    sourceId,
    (raw) => {
      if (isJsExpr(raw))
        throw new DomainError('conflict', 'Edit the configuration expression in its source file');
      const next = filterKeys(record(raw), (key) => !editableFields.has(key));
      const values = config === null ? select(source.inherited, editableFields) : config;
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
