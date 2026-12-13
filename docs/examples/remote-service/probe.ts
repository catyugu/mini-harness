import type { Context } from '@catyugu/mini-harness/cordis';
import type {} from '@catyugu/mini-harness/transport';
import { probe } from './probe-contract.js';

export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  ctx.harnessRoutes.expose(probe, { ping: ({ value }) => value });
}
