import { skillEndpoints } from '@mini-harness/skills';

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/web-app/manifest',
    entry: '@catyugu/mini-harness/client-skills/frontend/web',
  },
  clientEndpoints: Object.values(skillEndpoints),
};

export function apply() {}
