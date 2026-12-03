import type { ApprovalRequests } from './server/api.ts';
import { Service, type Plugin } from 'mini-harness/cordis';
import { entryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import { isRunning } from '@mini-harness/runs/run-state';
import { DomainError } from '@mini-harness/platform/errors';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { Approvals } from './server/approvals.ts';

export const metadata: PluginInfo = {
  title: 'Approvals',
  description: 'Pending user decisions',
};

const plugin: Plugin.Object = {
  inject: ['harnessChanges', 'harnessRuns', 'harnessSessions'],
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
    const requests: ApprovalRequests = Service.track({
      request(id, prompt, signal, executionId) {
        const caller = Service.caller(this);
        const instanceId = entryFiber(caller)?.entry?.options.id ?? 'fiber:' + caller.fiber.uid;
        return caller.fiber.run(async (lifetime) => {
          const release = ctx.harnessSessions.waitForUser(id, lifetime);
          try {
            return await approvals.request(id, executionId, instanceId, prompt, lifetime);
          } finally {
            release();
          }
        }, signal);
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
    ctx.effect(() => {
      const runs = ctx.harnessRuns;
      const changed = (event: Event) => {
        if (!(event instanceof CustomEvent)) return;
        const run = runs.info(event.detail.id);
        if (run && !isRunning(run)) approvals.finishRun(run.id);
      };
      runs.events.addEventListener('change', changed);
      return () => {
        runs.events.removeEventListener('change', changed);
        approvals.close();
      };
    });
    ctx.effect(() => {
      const { events } = ctx.harnessSessions;
      const changed = (event: Event) => {
        if (!(event instanceof CustomEvent)) return;
        const { id, permission } = event.detail;
        if (permission === 'fullAccess') approvals.approveSession(id);
      };
      events.addEventListener('permission', changed);
      return () => events.removeEventListener('permission', changed);
    });
    ctx.inject(['harnessRoutes'], (web) => {
      web.effect(() => web.harnessRoutes.register('GET', '/api/approvals', () => approvals.list()));
      web.effect(() =>
        web.harnessRoutes.register('POST', '/api/approvals', async ({ body }) => {
          const input = (await body()) as { id?: string; allow?: boolean } | null;
          if (typeof input?.id !== 'string' || typeof input.allow !== 'boolean')
            throw new DomainError('invalid_input', 'Choose allow or deny');
          approvals.decide(input.id, input.allow);
          return { ok: true };
        }),
      );
    });
  },
};

export default plugin;
