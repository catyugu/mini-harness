import { ConfigSchema } from '../shared/config.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { defineConfig } from '@mini-harness/plugin-api/configuration';
import { Check } from 'typebox/value';
import { ratioIssue, type ContextSettings } from '../shared/state.ts';

export const Config = defineConfig(ConfigSchema, (config) =>
  Check(ConfigSchema, config) ? ratioIssue(config) : 'Invalid context settings',
);

export function validateSettings(value: unknown): ContextSettings {
  if (!Check(ConfigSchema, value)) throw new DomainError('invalid_input', 'Invalid context settings');
  const issue = ratioIssue(value);
  if (issue) throw new DomainError('invalid_input', issue);
  return value;
}
