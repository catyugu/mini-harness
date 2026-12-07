import type { Context } from 'mini-harness/cordis';
import { RouteRegistry } from './router.ts';
import { Upgrades } from './upgrade.ts';
import { ProjectionChanges } from './projections.ts';

export default {
  provide: ['harnessRoutes', 'harnessUpgrades', 'harnessChanges'],
  apply(ctx: Context) {
    const routes = new RouteRegistry();
    const upgrades = new Upgrades();
    ctx.provide('harnessChanges', new ProjectionChanges());
    ctx.provide('harnessRoutes', routes);
    ctx.provide('harnessUpgrades', upgrades);
    ctx.on('harness/seal', () => {
      routes.seal();
      upgrades.close();
    });
    ctx.on('harness/drain', () => routes.drain());
  },
};
