import { randomBytes } from 'node:crypto';
import type { Context, Plugin } from '@mini-harness/cordis';

// Keep the credential for the launch lifetime, including plugin reactivation.
const tokens = new WeakMap<Context['harnessLaunch'], string>();

const authentication: Plugin.Object = {
  inject: ['harnessLaunch'],
  provide: ['harnessWebToken'],
  apply(ctx: Context) {
    const launch = ctx.harnessLaunch;
    const token = tokens.get(launch) ?? randomBytes(32).toString('hex');
    tokens.set(launch, token);
    ctx.provide('harnessWebToken', () => token);
  },
};

export default authentication;

declare module '@mini-harness/cordis' {
  interface Context {
    harnessWebToken(): string;
  }
}
