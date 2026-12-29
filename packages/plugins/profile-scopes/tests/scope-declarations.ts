import type { ProfileEntry } from '@mini-harness/cordis-include/profile';

export function scopeDeclarations(settings: { plugins: readonly ProfileEntry[] }): ProfileEntry[] {
  return settings.plugins.find(({ id }) => id === 'core:profile-scopes')?.config ?? [];
}
