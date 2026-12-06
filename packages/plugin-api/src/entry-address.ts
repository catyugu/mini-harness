import type { Fiber } from 'mini-harness/cordis';
import type { ScopeAddress } from './configuration.ts';
import { scopeOf } from './scopes.ts';

export function entryAddress(fiber: Fiber) {
  const path = fiber.entry!.options.id.split('/');
  const scope = scopeOf(fiber.ctx) ? (path.shift() as ScopeAddress) : undefined;
  return { id: path.join('/'), path, scope };
}
