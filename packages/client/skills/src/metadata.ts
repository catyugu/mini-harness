import { skillEndpoints } from '@mini-harness/skills';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-server/manifest',
    entry: '@catyugu/mini-harness/plugins/ui-skills/client',
  },
  clientEndpoints: Object.values(skillEndpoints),
};

export function apply() {}
