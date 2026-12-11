import { Context } from 'mini-harness/cordis';
import slotsPlugin from '@mini-harness/ui-slots/plugin/ui-slots/client';
import * as componentsPlugin from '@mini-harness/ui-components/plugin/ui-components/client';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en as common } from '@mini-harness/ui-slots/browser/common';
import { registerApprovalCard } from '../src/browser/approval-panel.tsx';
import { en } from '../src/browser/locale.ts';

declare global {
  interface Window {
    approvalCard: {
      request(key: string, persistent: boolean, enabled: boolean): void;
      settle(key: string, error?: string): void;
      calls(): readonly string[];
      dispose(): Promise<void>;
    };
  }
}

async function start() {
  const ctx = new Context();
  await ctx.plugin(slotsPlugin);
  await ctx.plugin(componentsPlugin);
  const slots = ctx.miniSlots;
  const labels: Record<string, string> = { ...common, ...en };
  const locale = { revision: 0 };
  slots.installLocale({
    getSnapshot: () => locale,
    subscribe: () => () => {},
    bind: () => (key: string) => labels[key] ?? key,
    resolveText: (value) => (typeof value === 'string' ? value : value.en),
    formatError: (error) => (error instanceof Error ? error.message : String(error)),
  });
  registerApprovalCard(ctx);
  const Card = slots.factory('conversation.approval.card');
  const changes = createNotifier(ctx.fiber.signal);
  let current = { key: 'first', persistent: true, enabled: true };
  const source = { getSnapshot: () => current, subscribe: changes.subscribe };
  const calls: string[] = [];
  const pending = new Map<string, { resolve(): void; reject(error: Error): void }>();
  function answer(key: string, choice: string) {
    calls.push(key + ':' + choice);
    return new Promise<void>((resolve, reject) => pending.set(key, { resolve, reject }));
  }
  slots.register(
    'conversation.approval.detail',
    ({ callId, scope }) => <output>{scope.sessionId + ':' + callId}</output>,
    {},
  );
  slots.register(
    'root',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { source },
      }),
      'approval',
    )(function ControlledCard({ useSource }) {
      const value = useSource((value) => value);
      return (
        <Card
          scope={{ kind: 'session', sessionId: 'caller-session' }}
          requestKey={value.key}
          title={'Request ' + value.key}
          description="Caller-owned operation"
          subject={{ name: 'External owner' }}
          callId={'tool-' + value.key}
          warning={{ label: 'Read scope', title: 'Caller policy', detail: 'Only this request.' }}
          allowLabel="Allow caller request"
          canAnswer={() => current.key === value.key && current.enabled}
          onAllow={() => answer(value.key, 'allow')}
          onReject={() => answer(value.key, 'reject')}
          {...(value.persistent ? { onAlways: () => answer(value.key, 'always') } : {})}
        />
      );
    }),
    {},
  );
  window.approvalCard = {
    request(key, persistent, enabled) {
      current = { key, persistent, enabled };
      changes.notify();
    },
    settle(key, error) {
      const request = pending.get(key);
      pending.delete(key);
      if (error === undefined) request?.resolve();
      else request?.reject(new Error(error));
    },
    calls: () => calls,
    dispose: () => ctx.fiber.dispose(),
  };
  ctx.emit('loader/settled');
}
void start();
