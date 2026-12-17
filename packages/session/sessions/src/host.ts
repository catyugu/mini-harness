import type { Context, Plugin } from '@mini-harness/cordis';
import { applicationResources } from '@mini-harness/scopes';
import { SessionRegistry } from './registry.ts';
import { observeHistoryAuthority } from './authority.ts';

function setup(ctx: Context) {
  const owner = applicationResources(ctx);
  const lifetime = ctx.fiber.signal;
  const offline = observeHistoryAuthority(
    ctx.harnessState.paths.home,
    () => ctx.harnessSessionPersistence.offline,
  );
  const registry = new SessionRegistry(
    ctx,
    ctx.harnessSessionPersistence,
    ctx.harnessState.paths,
    (keys) => ctx.harnessProfileScopes.forget(keys, lifetime),
    () => ctx.harnessProfile.assertWritable(),
  );
  ctx.effect(function* () {
    yield ctx.harnessProfileScopes.register(owner, 'session', (id) => registry.scopeDescriptor(id));
    yield owner.provide('harnessSessions', Object.assign(registry, offline === undefined ? {} : { offline }));
    yield async () => {
      await registry.close();
      registry.dispose();
    };
    ctx.on('session/membership-changed', (id) => ctx.harnessProfileScopes.changed(`session:${id}`));
    yield owner.provide('harnessWorkspaceSessionRemoval', (id: string) =>
      ctx.fiber.run(() => registry.removeWorkspaceSessions(id)),
    );
    ctx.on('harness/ready', () => registry.recoverCleanup());
    ctx.on('harness/quiesce', () => registry.close());
  });
}

export default {
  inject: ['harnessProfileScopes', 'harnessProfile', 'harnessSessionPersistence', 'harnessState'],
  provide: ['harnessSessions', 'harnessWorkspaceSessionRemoval'],
  apply: setup,
} satisfies Plugin.Object;
