import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Context, Plugin } from 'mini-harness/cordis';
import { readLocalSecret, writeLocalSecret } from '@mini-harness/platform/local-secret';

export const metadata = {
  title: 'Web Authentication',
  description: 'Provide the access token for the local web app.',
};

const authentication: Plugin.Object = {
  inject: ['harnessState', 'harnessLaunch'],
  provide: ['harnessWebToken'],
  apply(ctx: Context) {
    const launch = ctx.harnessLaunch;
    const file = join(ctx.harnessState.paths.home, 'instance-credential.json');
    let token = launch.token;
    ctx.provide('harnessWebToken', (reset = false) => {
      if (!launch.interactive || launch.token !== undefined) return (token ??= newToken());
      if (!reset) {
        if (token) return token;
        const stored = readLocalSecret(file);
        if (stored !== undefined) {
          if (!/^[a-f0-9]{64}$/.test(stored)) throw new Error('Invalid instance credential');
          return (token = stored);
        }
      }
      const next = newToken();
      writeLocalSecret(file, next);
      return (token = next);
    });
  },
};

function newToken() {
  return randomBytes(32).toString('hex');
}

export default authentication;

declare module 'mini-harness/cordis' {
  interface Context {
    harnessWebToken(reset?: boolean): string;
  }
}
