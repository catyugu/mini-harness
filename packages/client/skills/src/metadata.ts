import { skillEndpoints } from '@mini-harness/skills';

export const metadata = {
  browser: '@catyugu/mini-harness/plugins/ui-skills/client',
  clientEndpoints: Object.values(skillEndpoints),
};

export function apply() {}
