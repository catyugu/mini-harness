import { Service, type Context } from '@mini-harness/cordis';
import { RouteRegistry } from './router.ts';
import { Upgrades } from './upgrade.ts';
import { RequestWork } from './request-work.ts';

export default {
  provide: ['harnessRoutes', 'harnessUpgrades'],
  apply(ctx: Context) {
    const work = new RequestWork();
    const routes = new RouteRegistry(work);
    const upgrades = new Upgrades(work);
    ctx.provide('harnessRoutes', Service.track(routes));
    ctx.provide('harnessUpgrades', Service.track(upgrades));
    const seal = () => {
      routes.seal();
      upgrades.close();
    };
    const drain = () => work.close();
    ctx.on('harness/seal', seal);
    ctx.on('harness/drain', drain);
    ctx.effect(() => () => {
      seal();
      return drain();
    });
  },
};
