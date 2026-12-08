import { Service, type Context } from 'mini-harness/cordis';
import { RouteRegistry } from './router.ts';
import { Upgrades } from './upgrade.ts';
import { ProjectionChanges } from './projections.ts';

export default {
  provide: ['harnessRoutes', 'harnessUpgrades', 'harnessChanges'],
  apply(ctx: Context) {
    const routes = new RouteRegistry();
    const upgrades = new Upgrades();
    ctx.provide('harnessChanges', Service.track(new ProjectionChanges()));
    ctx.provide('harnessRoutes', Service.track(routes));
    ctx.provide('harnessUpgrades', Service.track(upgrades));
    const seal = () => {
      routes.seal();
      upgrades.close();
    };
    const drain = async () => {
      await Promise.all([routes.drain(), upgrades.drain()]);
    };
    ctx.on('harness/seal', seal);
    ctx.on('harness/drain', drain);
    ctx.effect(() => async () => {
      seal();
      await drain();
    });
  },
};
