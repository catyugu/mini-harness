import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import type { Greeting } from './index.ts';
import { greetingRemote } from './remote.ts';

export const inject = ['exampleGreeting', 'harnessRoutes'];
export function apply(ctx: Context) {
  const greeting: Greeting = ctx.exampleGreeting;
  const routes: RoutePort = ctx.harnessRoutes;
  routes.expose(greetingRemote, {
    hello: ({ name }) => ({
      greeting: greeting.greet(name) + (ctx.get('exampleSuffix') ?? ''),
    }),
  });
}
