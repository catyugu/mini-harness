import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Context, Plugin } from 'mini-harness/cordis';
import {
  LocalSecretProtectionError,
  readLocalSecret,
  writeLocalSecret,
} from '@mini-harness/platform/local-secret';

const authentication: Plugin.Object = {
  inject: ['harnessState', 'harnessLaunch'],
  provide: ['harnessWebToken'],
  apply(ctx: Context) {
    const launch = ctx.harnessLaunch;
    const file = join(ctx.harnessState.paths.home, 'instance-credential.json');
    let token = launch.token;
    let pending: Promise<string> | undefined;

    async function resolveToken(reset: boolean) {
      if (!launch.interactive || launch.token !== undefined) return (token ??= newToken());
      if (!reset) {
        if (token) return token;
        let stored: string | undefined;
        try {
          stored = await readLocalSecret(file);
        } catch (error) {
          // A protected credential this machine can no longer unprotect must not block the
          // server start; replace it rather than repeat the platform failure on every request.
          if (!(error instanceof LocalSecretProtectionError)) throw error;
          ctx.logger.warn('mini-harness: replacing the stored Web credential: %s', error.message);
        }
        if (stored !== undefined) {
          if (!/^[a-f0-9]{64}$/.test(stored)) throw new Error('Invalid instance credential');
          return (token = stored);
        }
      }
      const next = newToken();
      await writeLocalSecret(file, next);
      return (token = next);
    }

    ctx.provide('harnessWebToken', (reset = false) => {
      if (!reset && pending) return pending;
      pending = resolveToken(reset).catch((error) => {
        pending = undefined;
        throw error;
      });
      return pending;
    });
  },
};

function newToken() {
  return randomBytes(32).toString('hex');
}

export default authentication;

declare module 'mini-harness/cordis' {
  interface Context {
    harnessWebToken(reset?: boolean): Promise<string>;
  }
}
