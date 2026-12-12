import { Service, type Context } from '@catyugu/mini-harness/cordis';
import { RouteRegistry } from './router.ts';
import { Upgrades } from './upgrade.ts';
import { RequestWork } from './request-work.ts';
import { ProjectionChanges } from './projections.ts';
import { changesEndpoint } from './shared/projection-notice.ts';

export default {
  provide: ['harnessRoutes', 'harnessUpgrades', 'harnessChanges'],
  apply(ctx: Context) {
    const work = new RequestWork();
    const routes = new RouteRegistry(work);
    const upgrades = new Upgrades(work);
    ctx.provide('harnessChanges', Service.track(new ProjectionChanges()));
    ctx.provide('harnessRoutes', Service.track(routes));
    ctx.provide('harnessUpgrades', Service.track(upgrades));
    const changes = ctx.harnessChanges;
    ctx.harnessRoutes.register(changesEndpoint, (_, { stream, response }) => {
      response.once('close', changes.subscribe(stream.send));
      stream.send(changes.snapshot());
      return stream.closed;
    });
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
