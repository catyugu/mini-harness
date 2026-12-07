import type { Context } from 'mini-harness/cordis';
import { RouteRegistry } from './router.ts';
import { Upgrades } from './upgrade.ts';

export const metadata = {
  title: 'HTTP Routing',
  description: 'Route HTTP requests and connection upgrades to plugin handlers.',
};

export default {
  provide: ['harnessRoutes', 'harnessUpgrades'],
  apply(ctx: Context) {
    const routes = new RouteRegistry();
    const upgrades = new Upgrades();
    ctx.provide('harnessRoutes', routes);
    ctx.provide('harnessUpgrades', upgrades);
    ctx.on('harness/seal', () => {
      routes.seal();
      upgrades.close();
    });
    ctx.on('harness/drain', () => routes.drain());
  },
};
