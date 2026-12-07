import type { ScopeAddress } from './configuration.ts';

export function isScopeAddress(value: string): value is ScopeAddress {
  return /^[a-z][a-z0-9-]*:[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value);
}
