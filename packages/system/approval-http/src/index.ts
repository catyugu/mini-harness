import type { Context, Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import type { ProfileScopes } from '@mini-harness/scopes';
import { approvalRemote } from '@mini-harness/approval';
import type { RoutePort } from '@mini-harness/transport';

function setup(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  const { harnessChanges: changes, harnessApprovals: approvals, harnessSessions: sessions } = ctx;
  const scopes: ProfileScopes = ctx.harnessProfileScopes;

  async function selected(id: string, signal: AbortSignal) {
    sessions.assertAvailable(id);
    const owner = (await scopes.resolve(`session:${id}`, signal)).get('harnessApprovals');
    if (!owner) throw new DomainError('unavailable', 'Approval interaction is unavailable');
    return owner;
  }

  // Read the live requests from their owners, including inherited scopes whose
  // pending requests may predate a more specific provider.
  async function pending(signal: AbortSignal) {
    const addresses = new Set(sessions.list().flatMap(({ id }) => scopes.address(`session:${id}`)));
    const owners = new Set([approvals]);
    for (const address of addresses) {
      const owner = (await scopes.resolve(address, signal)).get('harnessApprovals');
      if (owner) owners.add(owner);
    }
    return [...owners].flatMap((owner) => owner.list().map((approval) => ({ owner, approval })));
  }

  changes.register('approvals');
  changes.register('approval-mode');
  ctx.on('approval/changed', (id) => changes.invalidate('approvals', id));
  ctx.on('approval/mode-changed', (id) => changes.invalidate('approval-mode', id));
  routes.expose(approvalRemote, {
    list: async (_, { signal }) => (await pending(signal)).map(({ approval }) => approval),
    decide: async ({ id, choice }, { signal }) => {
      const request = (await pending(signal)).find(({ approval }) => approval.id === id);
      if (!request) throw new DomainError('conflict', 'Approval is no longer pending');
      request.owner.decide(id, choice);
      return { ok: true as const };
    },
    readMode: async ({ id }, { signal }) => (await selected(id, signal)).getMode(id),
    writeMode: async ({ id, mode }, { signal }) => {
      (await selected(id, signal)).setMode(id, mode);
      return mode;
    },
  });
}

export default {
  inject: ['harnessRoutes', 'harnessChanges', 'harnessApprovals', 'harnessSessions', 'harnessProfileScopes'],
  apply: setup,
} satisfies Plugin.Object;
