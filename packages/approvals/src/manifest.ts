import type { ApprovalRequests } from './server/api.ts';
import { Service, type Plugin } from 'mini-harness/cordis';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { DomainError } from '@mini-harness/platform/errors';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { Approvals } from './server/approvals.ts';

export const metadata: PluginInfo = {
  title: 'Approvals',
  description: 'Pending user decisions',
  browser: 'packages/approvals/src/browser/setup.js',
  browserStyles: ['packages/approvals/src/browser/style.css'],
};

const plugin: Plugin.Object = {
  inject: ['harnessChanges', 'harnessSessions'],
  provide: ['harnessApprovalRequests'],
  apply(ctx) {
    const approvals = new Approvals();
    const changes = ctx.harnessChanges;
    ctx.effect(() => changes.register('approvals'));
    ctx.effect(() => {
      const changed = (event: Event) => {
        if (event instanceof CustomEvent) changes.invalidate('approvals', event.detail.id);
      };
      approvals.events.addEventListener('change', changed);
      return () => approvals.events.removeEventListener('change', changed);
    });
    ctx.effect(() => {
      const sessions = ctx.harnessSessions;
      const permission = (event: Event) => {
        if (event instanceof CustomEvent && event.detail.permission === 'fullAccess')
          approvals.approveSession(event.detail.id);
      };
      sessions.events.addEventListener('permission', permission);
      return () => sessions.events.removeEventListener('permission', permission);
    });
    const requests: ApprovalRequests = Service.track({
      request(id, prompt, signal, executionScope) {
        const caller = Service.caller(this);
        const instanceId = entryFiber(caller)?.entry?.options.id ?? 'fiber:' + caller.fiber.uid;
        ctx.harnessSessions.assertAvailable(id);
        return caller.fiber.run(
          (lifetime) => approvals.request(id, executionScope, instanceId, prompt, lifetime),
          signal,
        );
      },
    });
    ctx.provide('harnessApprovalRequests', requests);
    ctx.effect(() =>
      ctx.harnessSessions.beforeDelete({
        async quiesce(ids) {
          for (const id of ids) approvals.cancelSession(id);
        },
      }),
    );
    ctx.effect(() => () => approvals.close());
    ctx.inject(['harnessRoutes'], (web) => {
      web.effect(() => web.harnessRoutes.register('GET', '/api/approvals', () => approvals.list()));
      web.effect(() =>
        web.harnessRoutes.register('POST', '/api/approvals', async ({ body }) => {
          const input = (await body()) as { id?: unknown; choice?: unknown } | null;
          if (
            typeof input?.id !== 'string' ||
            (input.choice !== 'once' && input.choice !== 'session' && input.choice !== 'deny')
          )
            throw new DomainError('invalid_input', 'Choose an approval decision');
          approvals.decide(input.id, input.choice);
          return { ok: true };
        }),
      );
    });
  },
};

export default plugin;
