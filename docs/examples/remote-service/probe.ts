import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import { probe } from './probe-contract.js';

export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  routes.expose(probe, { ping: ({ value }) => value });
}
