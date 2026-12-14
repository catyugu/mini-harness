import { endpoint, Type } from '@catyugu/mini-harness/transport/endpoint';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import type { Greeting } from '../../greeting-service/src/plugin.ts';

export const inject = ['exampleGreeting', 'harnessRoutes'];
export function apply(ctx: Context) {
  const greeting: Greeting = ctx.exampleGreeting;
  const routes: RoutePort = ctx.harnessRoutes;
  routes.register(
    endpoint({
      method: 'GET',
      path: '/api/greeting/hello/:name',
      input: Type.Object({ name: Type.String() }),
      output: Type.Object({ greeting: Type.String() }),
    }),
    ({ name }) => ({
      greeting: greeting.greet(name) + (ctx.get('exampleSuffix') ?? ''),
    }),
  );
}
