import type { Context, Fiber } from '@catyugu/mini-harness/cordis';
import type { ScopeAddress } from '@mini-harness/cordis-include/profile';

export const scopeEntryPath = Symbol('mini-harness.scope-entry');

export function entryAddress(fiber: Fiber) {
  const fullId = fiber.entry!.options.id;
  const group = (fiber.ctx as Context & { [scopeEntryPath]?: string })[scopeEntryPath];
  const scope = group ? (group.slice(group.lastIndexOf('/') + 1) as ScopeAddress) : undefined;
  return { id: group ? fullId.slice(group.length + 1) : fullId, path: fullId.split('/'), scope };
}
