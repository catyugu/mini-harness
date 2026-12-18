import { ConfigSchema, ratioIssue, type ContextSettings } from '@mini-harness/context-management/shared';
import { DomainError } from '@mini-harness/operation-error';
import { defineConfig } from '@mini-harness/config-schema';
import { Check } from 'typebox/value';

export const Config = defineConfig(ConfigSchema, (config) =>
  Check(ConfigSchema, config) ? ratioIssue(config) : 'Invalid context settings',
);

export function validateSettings(value: unknown): ContextSettings {
  if (!Check(ConfigSchema, value)) throw new DomainError('invalid_input', 'Invalid context settings');
  const issue = ratioIssue(value);
  if (issue) throw new DomainError('invalid_input', issue);
  return value;
}
